CREATE FUNCTION public.invoice_email_store_allowance(_created_at timestamptz,_confirmed_at timestamptz) RETURNS integer LANGUAGE sql STABLE SET search_path=public AS $$ SELECT CASE WHEN _created_at > now()-interval '7 days' OR _confirmed_at IS NULL THEN 10 ELSE 50 END $$;
REVOKE ALL ON FUNCTION public.invoice_email_store_allowance(timestamptz,timestamptz) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.invoice_email_store_allowance(timestamptz,timestamptz) TO service_role;
CREATE OR REPLACE FUNCTION public.invoice_email_recipient_quota_hit(_store_id uuid,_recipient text)
RETURNS TABLE(allowed boolean,cap integer,first_refusal boolean,first_warning boolean,recipient_limited boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c integer; n integer; rn integer; was_alerted boolean; was_warned boolean; h text; today date := (now() AT TIME ZONE 'utc')::date;
BEGIN
 SELECT public.invoice_email_store_allowance(s.created_at,u.email_confirmed_at) INTO c
 FROM public.stores s LEFT JOIN auth.users u ON u.id=s.owner_id WHERE s.id=_store_id AND s.deactivated_at IS NULL;
 IF c IS NULL OR nullif(btrim(_recipient),'') IS NULL THEN RETURN QUERY SELECT false,coalesce(c,0),false,false,false; RETURN; END IF;
 h := encode(sha256(convert_to(lower(btrim(_recipient)),'UTF8')),'hex');
 INSERT INTO public.invoice_email_daily(store_id,day,sent) VALUES(_store_id,today,0) ON CONFLICT(store_id,day) DO NOTHING;
 SELECT d.sent,d.alerted,d.warning_alerted INTO n,was_alerted,was_warned FROM public.invoice_email_daily d WHERE d.store_id=_store_id AND d.day=today FOR UPDATE;
 IF n>=c THEN
  UPDATE public.invoice_email_daily SET alerted=true WHERE store_id=_store_id AND day=today;
  RETURN QUERY SELECT false,c,NOT was_alerted,false,false; RETURN;
 END IF;
 INSERT INTO public.invoice_email_recipient_daily(store_id,day,recipient_hash,sent) VALUES(_store_id,today,h,0) ON CONFLICT(store_id,day,recipient_hash) DO NOTHING;
 SELECT d.sent INTO rn FROM public.invoice_email_recipient_daily d WHERE d.store_id=_store_id AND d.day=today AND d.recipient_hash=h FOR UPDATE;
 IF rn>=3 THEN RETURN QUERY SELECT false,c,false,false,true; RETURN; END IF;
 UPDATE public.invoice_email_recipient_daily SET sent=sent+1 WHERE store_id=_store_id AND day=today AND recipient_hash=h;
 UPDATE public.invoice_email_daily SET sent=sent+1,warning_alerted=warning_alerted OR n+1>=c/2 WHERE store_id=_store_id AND day=today;
 RETURN QUERY SELECT true,c,false,NOT was_warned AND n+1>=c/2,false;
END $$;
-- Rollback-only regression checks: no auth rows or outbound emails are created.
DO $$
DECLARE sid uuid := gen_random_uuid(); sid2 uuid := gen_random_uuid(); q record; i integer;
BEGIN
 IF to_regprocedure('public.grant_admin_for_allowlisted_email()') IS NOT NULL OR EXISTS(SELECT 1 FROM pg_trigger WHERE tgname IN ('on_auth_user_created_grant_bm_admin','on_auth_user_confirmed_grant_bm_admin') AND tgrelid='auth.users'::regclass) THEN RAISE EXCEPTION 'Automatic admin grants remain'; END IF;
 IF public.invoice_email_store_allowance(now()-interval '8 days',now())<>50 THEN RAISE EXCEPTION 'Established confirmed allowance'; END IF;
 IF public.invoice_email_store_allowance(now(),now())<>10 THEN RAISE EXCEPTION 'New store allowance'; END IF;
 IF public.invoice_email_store_allowance(now()-interval '8 days',NULL)<>10 THEN RAISE EXCEPTION 'Unconfirmed owner allowance'; END IF;
 BEGIN
  INSERT INTO public.stores(id,owner_id,name,created_at,listing_visibility) VALUES(sid,'2322c8a3-32ef-4e35-9943-dfabc8db3b70','Rollback email allowance fixture',now()-interval '8 days','hidden'),(sid2,'2322c8a3-32ef-4e35-9943-dfabc8db3b70','Rollback new-store fixture',now(),'hidden');
  FOR i IN 1..3 LOOP
   SELECT * INTO q FROM public.invoice_email_recipient_quota_hit(sid,' Victim@Example.invalid ');
   IF NOT q.allowed OR q.cap<>50 THEN RAISE EXCEPTION 'First three recipient requests refused'; END IF;
  END LOOP;
  SELECT * INTO q FROM public.invoice_email_recipient_quota_hit(sid,'victim@example.invalid');
  IF q.allowed OR NOT q.recipient_limited THEN RAISE EXCEPTION 'Fourth normalized recipient request allowed'; END IF;
  IF (SELECT sent FROM public.invoice_email_daily WHERE store_id=sid)<>3 THEN RAISE EXCEPTION 'Recipient refusal spent store allowance'; END IF;
  FOR i IN 4..50 LOOP
   SELECT * INTO q FROM public.invoice_email_recipient_quota_hit(sid,'person'||i||'@example.invalid');
   IF NOT q.allowed OR q.first_warning IS DISTINCT FROM (i=25) THEN RAISE EXCEPTION 'Full store allowance or halfway warning failed at %',i; END IF;
  END LOOP;
  SELECT * INTO q FROM public.invoice_email_recipient_quota_hit(sid,'over@example.invalid');
  IF q.allowed OR NOT q.first_refusal THEN RAISE EXCEPTION '51st request or cap alert failed'; END IF;
  SELECT * INTO q FROM public.invoice_email_recipient_quota_hit(sid,'over2@example.invalid');
  IF q.allowed OR q.first_refusal THEN RAISE EXCEPTION 'Cap alert repeated'; END IF;
  FOR i IN 1..10 LOOP
   SELECT * INTO q FROM public.invoice_email_recipient_quota_hit(sid2,'person'||i||'@example.invalid');
   IF NOT q.allowed OR q.cap<>10 OR q.first_warning IS DISTINCT FROM (i=5) THEN RAISE EXCEPTION 'New-store cap, isolation or warning failed'; END IF;
  END LOOP;
  SELECT * INTO q FROM public.invoice_email_recipient_quota_hit(sid2,'over@example.invalid');
  IF q.allowed OR NOT q.first_refusal THEN RAISE EXCEPTION '11th new-store request allowed'; END IF;
  RAISE EXCEPTION USING ERRCODE='ZX001', MESSAGE='rollback regression fixtures';
 EXCEPTION WHEN SQLSTATE 'ZX001' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM public.stores WHERE id IN (sid,sid2)) THEN RAISE EXCEPTION 'Regression fixture retained'; END IF;
END $$;
