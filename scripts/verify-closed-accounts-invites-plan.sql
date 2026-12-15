-- Rollback-only regression checks for migrations 0078-0080.
-- Portable: no hard-coded IDs. It picks existing active accounts at run time and
-- skips the fixture section (with a notice) when a database has none.
-- Every fixture and every temporary change sits inside a block that is always
-- rolled back. No auth rows are created and nothing is emailed.
DO $$
DECLARE
  v_owner uuid; v_member uuid; v_admin uuid;
  sid uuid := gen_random_uuid(); sid_new uuid := gen_random_uuid();
  today date := (now() AT TIME ZONE 'utc')::date;
  q record; i integer; n integer; refused boolean;
BEGIN
  -- 1. Standing guarantees
  IF has_function_privilege('authenticated','public.is_subscription_active(uuid)','EXECUTE')
     OR has_function_privilege('authenticated','public.txc_balance(uuid)','EXECUTE')
     OR has_function_privilege('anon','public.is_subscription_active(uuid)','EXECUTE')
     OR has_function_privilege('anon','public.txc_balance(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Billing helpers are callable by browser roles';
  END IF;
  IF NOT has_function_privilege('service_role','public.is_subscription_active(uuid)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.txc_balance(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Billing cron lost access to its helpers';
  END IF;
  IF has_function_privilege('authenticated','public.is_active_user(uuid)','EXECUTE')
     OR has_function_privilege('authenticated','public.revoke_user_sessions(uuid)','EXECUTE')
     OR has_function_privilege('authenticated','public.store_invite_quota_hit(uuid,uuid[])','EXECUTE') THEN
    RAISE EXCEPTION 'Server-only helpers are callable by signed-in users';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND c.relrowsecurity
              AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=c.relname
                               AND p.policyname='Closed accounts have no access' AND p.permissive='RESTRICTIVE')) THEN
    RAISE EXCEPTION 'A protected table is missing the closed-account rule';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND NOT c.relrowsecurity) THEN
    RAISE EXCEPTION 'A public table has row security switched off';
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles r WHERE r.revoked_at IS NULL AND NOT public.is_active_user(r.user_id))
     OR EXISTS (SELECT 1 FROM public.store_members m WHERE m.revoked_at IS NULL AND NOT public.is_active_user(m.user_id)) THEN
    RAISE EXCEPTION 'A closed account still holds an unrevoked role or store membership';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.sessions s WHERE NOT public.is_active_user(s.user_id)) THEN
    RAISE EXCEPTION 'A closed account still has a sign-in session';
  END IF;

  -- 2. Fixtures (always rolled back)
  SELECT u.id INTO v_owner FROM auth.users u
   WHERE public.is_active_user(u.id) AND u.created_at < now() - interval '8 days' AND u.email_confirmed_at IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id=u.id AND r.role='admin')
     AND EXISTS (SELECT 1 FROM public.subscriptions s WHERE s.user_id=u.id)
     AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id=u.id)
   ORDER BY u.created_at LIMIT 1;
  SELECT u.id INTO v_member FROM auth.users u
   WHERE public.is_active_user(u.id) AND u.id <> v_owner
     AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id=u.id AND r.role='admin')
   ORDER BY u.created_at LIMIT 1;
  SELECT r.user_id INTO v_admin FROM public.user_roles r
   WHERE r.role='admin' AND r.revoked_at IS NULL AND public.is_active_user(r.user_id) LIMIT 1;
  IF v_owner IS NULL OR v_member IS NULL THEN
    RAISE NOTICE 'No suitable active accounts: fixture checks skipped';
    RETURN;
  END IF;

  BEGIN
    INSERT INTO public.stores(id, owner_id, name, created_at, listing_visibility) VALUES
      (sid, v_owner, 'Rollback fixture established', now() - interval '8 days', 'hidden'),
      (sid_new, v_owner, 'Rollback fixture new', now(), 'hidden');
    DELETE FROM public.store_invite_daily d WHERE d.day = today AND d.scope='inviter' AND d.subject_id IN (v_owner, v_member, v_admin);

    -- 2a. Invitation limits: 20 per established sender
    FOR i IN 1..20 LOOP
      SELECT * INTO q FROM public.store_invite_quota_hit(v_owner, ARRAY[sid]);
      IF NOT q.allowed OR q.cap <> 20 THEN RAISE EXCEPTION 'Invitation % of 20 refused', i; END IF;
    END LOOP;
    SELECT * INTO q FROM public.store_invite_quota_hit(v_owner, ARRAY[sid]);
    IF q.allowed OR q.reason <> 'inviter' OR q.cap <> 20 THEN RAISE EXCEPTION '21st invitation from one sender allowed'; END IF;
    IF (SELECT sent FROM public.store_invite_daily WHERE scope='store' AND subject_id=sid AND day=today) <> 20 THEN
      RAISE EXCEPTION 'A refused invitation spent the store allowance';
    END IF;

    -- 2b. A combined invitation counts once for the sender and once per store
    SELECT * INTO q FROM public.store_invite_quota_hit(v_member, ARRAY[sid, sid_new, sid]);
    IF NOT q.allowed THEN RAISE EXCEPTION 'Combined invitation refused'; END IF;
    IF (SELECT sent FROM public.store_invite_daily WHERE scope='inviter' AND subject_id=v_member AND day=today) <> 1
       OR (SELECT sent FROM public.store_invite_daily WHERE scope='store' AND subject_id=sid AND day=today) <> 21
       OR (SELECT sent FROM public.store_invite_daily WHERE scope='store' AND subject_id=sid_new AND day=today) <> 1 THEN
      RAISE EXCEPTION 'Combined invitation counted wrongly';
    END IF;

    -- 2c. New store: 10 a day; a refusal changes no counter
    UPDATE public.store_invite_daily SET sent = 10 WHERE scope='store' AND subject_id=sid_new AND day=today;
    SELECT * INTO q FROM public.store_invite_quota_hit(v_member, ARRAY[sid, sid_new]);
    IF q.allowed OR q.reason <> 'store' OR q.cap <> 10 THEN RAISE EXCEPTION 'New-store limit of 10 not enforced'; END IF;
    IF (SELECT sent FROM public.store_invite_daily WHERE scope='inviter' AND subject_id=v_member AND day=today) <> 1
       OR (SELECT sent FROM public.store_invite_daily WHERE scope='store' AND subject_id=sid AND day=today) <> 21 THEN
      RAISE EXCEPTION 'A refused combined invitation changed a counter';
    END IF;

    -- 2d. Established store: 50 a day, and admins are exempt from the per-sender limit only
    IF v_admin IS NOT NULL THEN
      FOR i IN 22..50 LOOP
        SELECT * INTO q FROM public.store_invite_quota_hit(v_admin, ARRAY[sid]);
        IF NOT q.allowed THEN RAISE EXCEPTION 'Admin invitation % refused', i; END IF;
      END LOOP;
      SELECT * INTO q FROM public.store_invite_quota_hit(v_admin, ARRAY[sid]);
      IF q.allowed OR q.reason <> 'store' OR q.cap <> 50 THEN RAISE EXCEPTION 'Admin bypassed the per-store limit of 50'; END IF;
      IF EXISTS (SELECT 1 FROM public.store_invite_daily WHERE scope='inviter' AND subject_id=v_admin AND day=today AND sent > 0) THEN
        RAISE EXCEPTION 'Admin was counted against the per-sender limit';
      END IF;
    END IF;

    -- 2e. Revoked store membership counts as absent
    INSERT INTO public.store_members(store_id, user_id, role) VALUES (sid, v_member, 'manager');
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_member::text, true);
    IF public.store_access_level(sid) <> 2 THEN RAISE EXCEPTION 'Manager membership not honoured'; END IF;
    UPDATE public.store_members SET revoked_at = now() WHERE store_id = sid AND user_id = v_member;
    IF public.store_access_level(sid) <> 0 THEN RAISE EXCEPTION 'Revoked membership still grants access'; END IF;

    -- 2f. Plan limits: blocked refuses, inconclusive refuses, undecided trial is allowed
    UPDATE public.subscriptions SET status='blocked', grace_period_ends_at=NULL WHERE user_id = v_owner;
    refused := false;
    BEGIN
      INSERT INTO public.invoices(store_id, chain, fiat_amount, fiat_currency, status, description, expires_at)
      VALUES (sid, NULL, 1, 'USD', 'pending', 'Rollback fixture', now() + interval '15 minutes');
    EXCEPTION WHEN SQLSTATE 'P0402' THEN refused := true;
    END;
    IF NOT refused THEN RAISE EXCEPTION 'Blocked plan was allowed a new sale'; END IF;

    BEGIN
      UPDATE public.subscriptions SET plan_id='free', status='trialing', free_tier_metric='days', free_tier_started_at=NULL WHERE user_id = v_owner;
      refused := false;
      BEGIN
        INSERT INTO public.invoices(store_id, chain, fiat_amount, fiat_currency, status, description, expires_at)
        VALUES (sid, NULL, 1, 'USD', 'pending', 'Rollback fixture', now() + interval '15 minutes');
      EXCEPTION WHEN SQLSTATE 'P0402' THEN refused := true;
      END;
      IF NOT refused THEN RAISE EXCEPTION 'Inconclusive plan status was allowed a new sale'; END IF;
    EXCEPTION WHEN not_null_violation OR check_violation THEN
      RAISE NOTICE 'Inconclusive-status check skipped: this schema cannot store a missing start date';
    END;

    UPDATE public.subscriptions SET plan_id='free', status='trialing', free_tier_metric=NULL, free_tier_started_at=now() WHERE user_id = v_owner;
    INSERT INTO public.invoices(store_id, chain, fiat_amount, fiat_currency, status, description, expires_at)
    VALUES (sid, NULL, 1, 'USD', 'pending', 'Rollback fixture', now() + interval '15 minutes');

    -- 2g. A signed-in user cannot write their own closure details
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
    IF public.store_access_level(sid) <> 4 THEN RAISE EXCEPTION 'Active owner lost access'; END IF;
    refused := false;
    BEGIN
      SET LOCAL ROLE authenticated;
      UPDATE public.profiles SET deactivated_reason = 'self-edit' WHERE user_id = v_owner;
      GET DIAGNOSTICS n = ROW_COUNT;
      RESET ROLE;
      IF n = 0 THEN refused := true; END IF;
    EXCEPTION WHEN insufficient_privilege THEN refused := true;
    END;
    RESET ROLE;
    IF NOT refused THEN RAISE EXCEPTION 'A user changed their own closure details'; END IF;

    -- 2h. A closed account is denied by helpers, by row rules and by the invitation limiter
    UPDATE public.profiles SET deactivated_at = now() WHERE user_id = v_owner;
    IF public.is_active_caller() OR public.owns_store(sid) OR public.store_access_level(sid) <> 0
       OR public.has_role(v_owner, 'merchant'::public.app_role) THEN
      RAISE EXCEPTION 'Closed account kept helper access';
    END IF;
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO n FROM public.stores st WHERE st.id IN (sid, sid_new);
    RESET ROLE;
    IF n <> 0 THEN RAISE EXCEPTION 'Closed account can still read its stores'; END IF;
    SET LOCAL ROLE authenticated;
    UPDATE public.profiles SET deactivated_at = NULL WHERE user_id = v_owner;
    GET DIAGNOSTICS n = ROW_COUNT;
    RESET ROLE;
    IF n <> 0 THEN RAISE EXCEPTION 'Closed account reopened itself'; END IF;
    SELECT * INTO q FROM public.store_invite_quota_hit(v_owner, ARRAY[sid]);
    IF q.allowed THEN RAISE EXCEPTION 'Closed account was allowed to invite'; END IF;

    RAISE EXCEPTION USING ERRCODE='ZX001', MESSAGE='rollback regression fixtures';
  EXCEPTION WHEN SQLSTATE 'ZX001' THEN NULL;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  IF EXISTS (SELECT 1 FROM public.stores WHERE id IN (sid, sid_new)) THEN RAISE EXCEPTION 'Regression fixture retained'; END IF;
END $$;
