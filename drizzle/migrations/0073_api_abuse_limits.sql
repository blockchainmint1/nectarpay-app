CREATE TABLE IF NOT EXISTS public.api_store_rate_counters (
  store_id uuid NOT NULL,
  window_start timestamptz NOT NULL,
  hits integer NOT NULL DEFAULT 0,
  PRIMARY KEY (store_id, window_start)
);
ALTER TABLE public.api_store_rate_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.api_store_rate_counters FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.api_store_rate_hit(_store_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE w timestamptz := date_trunc('minute', now()); n integer;
BEGIN
  INSERT INTO api_store_rate_counters(store_id, window_start, hits) VALUES (_store_id, w, 1)
  ON CONFLICT (store_id, window_start) DO UPDATE SET hits = api_store_rate_counters.hits + 1
  RETURNING hits INTO n;
  IF random() < 0.01 THEN DELETE FROM api_store_rate_counters WHERE window_start < now() - interval '1 hour'; END IF;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.api_store_rate_hit(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.api_store_rate_hit(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_api_key_cap()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('api_key_cap:' || NEW.store_id::text));
  IF (SELECT count(*) FROM api_keys WHERE store_id = NEW.store_id AND revoked_at IS NULL) >= 10 THEN
    RAISE EXCEPTION 'A store can have at most 10 active API keys. Revoke one first.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.enforce_api_key_cap() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS api_key_cap ON public.api_keys;
CREATE TRIGGER api_key_cap BEFORE INSERT ON public.api_keys FOR EACH ROW EXECUTE FUNCTION public.enforce_api_key_cap();

CREATE TABLE IF NOT EXISTS public.invoice_email_daily (
  store_id uuid NOT NULL,
  day date NOT NULL,
  sent integer NOT NULL DEFAULT 0,
  alerted boolean NOT NULL DEFAULT false,
  PRIMARY KEY (store_id, day)
);
ALTER TABLE public.invoice_email_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_email_daily FROM anon, authenticated;

-- Claims one send. Returns allowed, the cap, and whether this is the first refusal today (alert once).
CREATE OR REPLACE FUNCTION public.invoice_email_quota_hit(_store_id uuid)
RETURNS TABLE(allowed boolean, cap integer, first_refusal boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c integer; n integer; was_alerted boolean;
BEGIN
  SELECT CASE WHEN s.created_at > now() - interval '7 days' THEN 10 ELSE 50 END INTO c FROM stores s WHERE s.id = _store_id;
  IF c IS NULL THEN RETURN QUERY SELECT false, 0, false; RETURN; END IF;
  INSERT INTO invoice_email_daily(store_id, day, sent) VALUES (_store_id, (now() AT TIME ZONE 'utc')::date, 0)
  ON CONFLICT (store_id, day) DO NOTHING;
  SELECT d.sent, d.alerted INTO n, was_alerted FROM invoice_email_daily d
   WHERE d.store_id = _store_id AND d.day = (now() AT TIME ZONE 'utc')::date FOR UPDATE;
  IF n >= c THEN
    UPDATE invoice_email_daily SET alerted = true WHERE store_id = _store_id AND day = (now() AT TIME ZONE 'utc')::date;
    RETURN QUERY SELECT false, c, NOT was_alerted; RETURN;
  END IF;
  UPDATE invoice_email_daily SET sent = sent + 1 WHERE store_id = _store_id AND day = (now() AT TIME ZONE 'utc')::date;
  RETURN QUERY SELECT true, c, false;
END $$;
REVOKE ALL ON FUNCTION public.invoice_email_quota_hit(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.invoice_email_quota_hit(uuid) TO service_role;