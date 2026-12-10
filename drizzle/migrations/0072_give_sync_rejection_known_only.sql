ALTER TABLE public.hme_give_sync ADD COLUMN IF NOT EXISTS unknown_rejected_count int NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.record_give_sync_rejection(_status int, _partner text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _known boolean;
BEGIN
  _known := _partner = '446c19d0-d1b6-4bc1-84d7-c46585cb78ae' OR EXISTS (
    SELECT 1 FROM public.card_partners p
     WHERE p.id::text = _partner
       AND 'wallet.give.nectar-pay.com' = ANY (p.card_domains));
  IF _known THEN
    UPDATE public.hme_give_sync
       SET last_rejected_at = now(),
           last_rejected_status = _status,
           last_rejected_partner = left(_partner, 64),
           rejected_count = rejected_count + 1
     WHERE id = 1;
  ELSE
    UPDATE public.hme_give_sync SET unknown_rejected_count = unknown_rejected_count + 1 WHERE id = 1;
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.record_give_sync_rejection(int, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_give_sync_rejection(int, text) TO service_role;