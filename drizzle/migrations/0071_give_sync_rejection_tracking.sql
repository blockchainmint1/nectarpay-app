ALTER TABLE public.hme_give_sync
  ADD COLUMN IF NOT EXISTS last_rejected_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_rejected_status int,
  ADD COLUMN IF NOT EXISTS last_rejected_partner text,
  ADD COLUMN IF NOT EXISTS rejected_count int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stale_alerted_at timestamptz;

CREATE OR REPLACE FUNCTION public.record_give_sync_rejection(_status int, _partner text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.hme_give_sync
     SET last_rejected_at = now(),
         last_rejected_status = _status,
         last_rejected_partner = left(coalesce(_partner, ''), 64),
         rejected_count = rejected_count + 1
   WHERE id = 1;
$$;
REVOKE EXECUTE ON FUNCTION public.record_give_sync_rejection(int, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_give_sync_rejection(int, text) TO service_role;