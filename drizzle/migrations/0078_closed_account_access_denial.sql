-- 1. Evidence-preserving revocation columns
ALTER TABLE public.user_roles ADD COLUMN IF NOT EXISTS revoked_at timestamptz, ADD COLUMN IF NOT EXISTS revoked_by uuid;
ALTER TABLE public.store_members ADD COLUMN IF NOT EXISTS revoked_at timestamptz, ADD COLUMN IF NOT EXISTS revoked_by uuid;
COMMENT ON COLUMN public.user_roles.revoked_at IS 'When set the role is treated as absent everywhere; the row is kept as evidence. Reopening an account never clears it.';
COMMENT ON COLUMN public.store_members.revoked_at IS 'When set the membership is treated as absent everywhere; the row is kept as evidence. Only an explicit new grant clears it.';

-- 2. Active-account helpers
CREATE OR REPLACE FUNCTION public.is_active_user(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT _user_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = _user_id AND p.deactivated_at IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = _user_id AND u.banned_until > now());
$$;
REVOKE ALL ON FUNCTION public.is_active_user(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_user(uuid) TO service_role;

-- Caller-only form: signed-in users can ask about themselves, never about someone else.
CREATE OR REPLACE FUNCTION public.is_active_caller()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.is_active_user(auth.uid());
$$;
REVOKE ALL ON FUNCTION public.is_active_caller() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_caller() TO authenticated, service_role;

-- 3. Authorization helpers honour closure and revocation
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role app_role)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF auth.uid() IS NULL OR _user_id IS DISTINCT FROM auth.uid() THEN
    RETURN false;
  END IF;
  IF NOT public.is_active_user(_user_id) THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role = _role AND revoked_at IS NULL
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.owns_store(_store_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT public.is_active_caller() AND EXISTS (
    SELECT 1 FROM public.stores
    WHERE id = _store_id
      AND (owner_id = auth.uid() OR public.has_role(auth.uid(), 'admin'))
  );
$$;

CREATE OR REPLACE FUNCTION public.store_access_level(_store_id uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE WHEN NOT public.is_active_caller() THEN 0 ELSE COALESCE(
    (SELECT 4 FROM public.stores s
      WHERE s.id = _store_id
        AND (s.owner_id = auth.uid() OR public.has_role(auth.uid(), 'admin'))),
    (SELECT CASE m.role WHEN 'admin' THEN 3 WHEN 'manager' THEN 2 ELSE 1 END
       FROM public.store_members m
      WHERE m.store_id = _store_id AND m.user_id = auth.uid() AND m.revoked_at IS NULL),
    0) END;
$$;

-- Service-run admin checks (actor passed in) honour closure and revocation too
CREATE OR REPLACE FUNCTION public.cancel_donation_address_change(_address text, _actor uuid)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE r public.egiving_recipients%ROWTYPE;
BEGIN
 IF NOT public.is_active_user(_actor) OR NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=_actor AND role='admin' AND revoked_at IS NULL) THEN RAISE EXCEPTION 'Forbidden'; END IF;
 PERFORM 1 FROM public.hme_give_sync WHERE id=1 FOR UPDATE;
 SELECT * INTO r FROM public.egiving_recipients WHERE address=_address AND kind='church' FOR UPDATE;
 IF NOT FOUND OR r.pending_address IS NULL THEN RAISE EXCEPTION 'No pending address change'; END IF;
 UPDATE public.egiving_recipients SET pending_address=NULL,pending_payload=NULL,pending_activates_at=NULL WHERE address=_address;
 INSERT INTO public.security_events(kind,actor_id,detail) VALUES('donation_feed_changed',_actor,jsonb_build_object('action','address_change_cancelled','slug',r.slug,'old_address',r.address,'new_address',r.pending_address));
 RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION public.review_donation_snapshot(_id uuid, _approve boolean, _actor uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE r public.egiving_sync_reviews%ROWTYPE; result jsonb;
BEGIN
 IF NOT public.is_active_user(_actor) OR NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=_actor AND role='admin' AND revoked_at IS NULL) THEN RAISE EXCEPTION 'Forbidden'; END IF;
 PERFORM 1 FROM public.hme_give_sync WHERE id=1 FOR UPDATE;
 SELECT * INTO r FROM public.egiving_sync_reviews WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR r.status<>'pending' THEN RAISE EXCEPTION 'Review is no longer pending'; END IF;
 IF _approve THEN result:=public.apply_nectargive_snapshot(r.snapshot,true); ELSE result:=jsonb_build_object('ok',true); END IF;
 UPDATE public.egiving_sync_reviews SET status=CASE WHEN _approve THEN 'approved' ELSE 'rejected' END,reviewed_at=now(),actor_id=_actor WHERE id=_id;
 UPDATE public.hme_give_sync SET last_error=NULL WHERE id=1;
 INSERT INTO public.security_events(kind,actor_id,detail) VALUES('donation_feed_changed',_actor,jsonb_build_object('action',CASE WHEN _approve THEN 'list_removal_approved' ELSE 'list_removal_rejected' END,'review_id',_id));
 RETURN result;
END $function$;

-- Plan limit: inconclusive status refuses; a revoked admin role no longer exempts
CREATE OR REPLACE FUNCTION public.enforce_plan_limit_on_invoice()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE owner uuid;
BEGIN
  SELECT owner_id INTO owner FROM public.stores WHERE id = NEW.store_id;
  IF owner IS NULL THEN RETURN NEW; END IF;
  -- Admin-managed stores (Fast Start starters) keep working.
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = owner AND role = 'admin' AND revoked_at IS NULL) THEN RETURN NEW; END IF;
  IF NOT COALESCE(public.is_subscription_active(owner), false) THEN
    RAISE EXCEPTION 'This store has reached its NectarPay plan limit, so new sales are paused. The store owner can upgrade under Billing.'
      USING ERRCODE = 'P0402';
  END IF;
  RETURN NEW;
END $function$;

-- 4. Own-row visibility ignores revoked rows
DROP POLICY IF EXISTS "Users can view own roles" ON public.user_roles;
CREATE POLICY "Users can view own roles" ON public.user_roles FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id AND revoked_at IS NULL);
DROP POLICY IF EXISTS "Members see their own membership" ON public.store_members;
CREATE POLICY "Members see their own membership" ON public.store_members FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()) AND revoked_at IS NULL);

-- 5. One restrictive rule on every protected table: a closed account matches nothing
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT c.relname FROM pg_class c
            WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t.relname AND policyname='Closed accounts have no access') THEN
      EXECUTE format('CREATE POLICY "Closed accounts have no access" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING ((select public.is_active_caller())) WITH CHECK ((select public.is_active_caller()))', t.relname);
    END IF;
  END LOOP;
END $$;

-- 6. Browser sessions cannot write closure or revocation fields
CREATE OR REPLACE FUNCTION public.guard_profile_closure_fields()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.deactivated_at := NULL; NEW.deactivated_by := NULL; NEW.deactivated_reason := NULL;
    RETURN NEW;
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.deactivated_at IS DISTINCT FROM OLD.deactivated_at
     OR NEW.deactivated_by IS DISTINCT FROM OLD.deactivated_by
     OR NEW.deactivated_reason IS DISTINCT FROM OLD.deactivated_reason THEN
    RAISE EXCEPTION 'Only NectarPay staff can change account closure details.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS profiles_guard_closure_fields ON public.profiles;
CREATE TRIGGER profiles_guard_closure_fields BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_closure_fields();

CREATE OR REPLACE FUNCTION public.guard_revocation_fields()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.revoked_at := NULL; NEW.revoked_by := NULL;
    RETURN NEW;
  END IF;
  IF NEW.revoked_at IS DISTINCT FROM OLD.revoked_at OR NEW.revoked_by IS DISTINCT FROM OLD.revoked_by THEN
    RAISE EXCEPTION 'Revocation details can only be changed by NectarPay.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS user_roles_guard_revocation ON public.user_roles;
CREATE TRIGGER user_roles_guard_revocation BEFORE INSERT OR UPDATE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.guard_revocation_fields();
DROP TRIGGER IF EXISTS store_members_guard_revocation ON public.store_members;
CREATE TRIGGER store_members_guard_revocation BEFORE INSERT OR UPDATE ON public.store_members
  FOR EACH ROW EXECUTE FUNCTION public.guard_revocation_fields();

-- 7. Server-only: end every sign-in session of one account
CREATE OR REPLACE FUNCTION public.revoke_user_sessions(_user_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE n integer;
BEGIN
  IF _user_id IS NULL THEN RAISE EXCEPTION 'user id required'; END IF;
  DELETE FROM auth.sessions WHERE user_id = _user_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.revoke_user_sessions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_user_sessions(uuid) TO service_role;

-- 8. Private billing helpers are server-only
REVOKE ALL ON FUNCTION public.is_subscription_active(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.txc_balance(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_subscription_active(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.txc_balance(uuid) TO service_role;

-- 9. Bring already-closed accounts in line (rows kept, marked revoked; sessions ended)
UPDATE public.user_roles r SET revoked_at = now()
 WHERE r.revoked_at IS NULL AND NOT public.is_active_user(r.user_id);
UPDATE public.store_members m SET revoked_at = now()
 WHERE m.revoked_at IS NULL AND NOT public.is_active_user(m.user_id);
DELETE FROM auth.sessions s WHERE NOT public.is_active_user(s.user_id);

-- 10. Refuse the whole change unless an active owner keeps access and a closed one has none
DO $$
DECLARE act uuid; act_store uuid; dead uuid; dead_store uuid; n integer;
BEGIN
  SELECT st.owner_id, st.id INTO act, act_store FROM public.stores st
   WHERE st.deactivated_at IS NULL AND public.is_active_user(st.owner_id) LIMIT 1;
  SELECT st.owner_id, st.id INTO dead, dead_store FROM public.stores st
   WHERE NOT public.is_active_user(st.owner_id) LIMIT 1;
  IF act IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', act, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', act::text, true);
    IF NOT public.is_active_caller() OR NOT public.owns_store(act_store) OR public.store_access_level(act_store) <> 4 THEN
      RAISE EXCEPTION 'self-test failed: active owner lost access';
    END IF;
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO n FROM public.stores WHERE id = act_store;
    RESET ROLE;
    IF n <> 1 THEN RAISE EXCEPTION 'self-test failed: active owner cannot read own store'; END IF;
  END IF;
  IF dead IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', dead, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', dead::text, true);
    IF public.is_active_caller() OR public.owns_store(dead_store) OR public.store_access_level(dead_store) <> 0 THEN
      RAISE EXCEPTION 'self-test failed: closed owner kept helper access';
    END IF;
    SET LOCAL ROLE authenticated;
    SELECT count(*) INTO n FROM public.stores WHERE owner_id = dead;
    RESET ROLE;
    IF n <> 0 THEN RAISE EXCEPTION 'self-test failed: closed owner can still read stores'; END IF;
  END IF;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
END $$;