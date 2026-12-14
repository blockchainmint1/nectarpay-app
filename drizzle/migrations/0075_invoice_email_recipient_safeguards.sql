CREATE TABLE public.invoice_email_recipient_daily (
 store_id uuid NOT NULL REFERENCES public.stores(id), day date NOT NULL, recipient_hash text NOT NULL, sent integer NOT NULL DEFAULT 0,
 PRIMARY KEY(store_id,day,recipient_hash)
);
GRANT ALL ON public.invoice_email_recipient_daily TO service_role;
ALTER TABLE public.invoice_email_recipient_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_email_daily ADD COLUMN warning_alerted boolean NOT NULL DEFAULT false;
CREATE FUNCTION public.invoice_email_recipient_quota_hit(_store_id uuid,_recipient text)
RETURNS TABLE(allowed boolean,cap integer,first_refusal boolean,first_warning boolean,recipient_limited boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c integer; n integer; rn integer; was_alerted boolean; was_warned boolean; h text; today date := (now() AT TIME ZONE 'utc')::date;
BEGIN
 SELECT CASE WHEN s.created_at > now()-interval '7 days' OR u.email_confirmed_at IS NULL THEN 10 ELSE 50 END INTO c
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
REVOKE ALL ON FUNCTION public.invoice_email_recipient_quota_hit(uuid,text) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.invoice_email_recipient_quota_hit(uuid,text) TO service_role;
COMMENT ON FUNCTION public.invoice_email_quota_hit(uuid) IS 'DEPRECATED: legacy published sender; replaced by invoice_email_recipient_quota_hit(uuid,text). Retained for deployment compatibility.';