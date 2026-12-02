-- Rollback-only: exercises the real atomic sticker functions without retaining a bill.
BEGIN;
DO $$
DECLARE f public.fast_enrollments%ROWTYPE; old_id uuid; new_id uuid; original_expiry timestamptz; refused boolean;
BEGIN
 SELECT e.* INTO f FROM public.fast_enrollments e JOIN public.stores s ON s.id=e.store_id WHERE e.status='activated' AND e.released_at IS NULL AND s.deactivated_at IS NULL AND NOT EXISTS(SELECT 1 FROM public.invoices i JOIN public.sticker_invoice_guards g ON g.invoice_id=i.id WHERE i.address=e.tsd_address AND i.status IN ('pending','detected','underpaid') AND i.expires_at>now()) LIMIT 1;
 IF f.id IS NULL THEN RAISE EXCEPTION 'No available enrollment for rollback-only test'; END IF;
 old_id:=public.create_sticker_invoice(f.coin_id,123.45,ARRAY[]::text[]);
 SELECT expires_at INTO original_expiry FROM public.invoices WHERE id=old_id;
 IF original_expiry<>now()+interval '15 minutes' THEN RAISE EXCEPTION 'Payment window changed'; END IF;
 IF public.release_idle_sticker_hold(old_id) THEN RAISE EXCEPTION 'Fresh hold released'; END IF;
 UPDATE public.invoices SET created_at=now()-interval '6 minutes',last_viewed_at=NULL,wallet_event_at=NULL WHERE id=old_id;
 IF NOT public.release_idle_sticker_hold(old_id) THEN RAISE EXCEPTION 'Idle hold did not release'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.invoices WHERE id=old_id AND status='pending' AND expires_at=original_expiry) THEN RAISE EXCEPTION 'Original payment tracking lost'; END IF;
 refused:=false;
 BEGIN PERFORM public.create_sticker_invoice(f.coin_id,123.45,ARRAY[]::text[]); EXCEPTION WHEN OTHERS THEN IF SQLERRM LIKE 'Another shopper%' THEN refused:=true; ELSE RAISE; END IF; END;
 IF NOT refused THEN RAISE EXCEPTION 'Equal-amount overlap was allowed'; END IF;
 new_id:=public.create_sticker_invoice(f.coin_id,234.56,ARRAY[]::text[]);
 IF new_id IS NULL THEN RAISE EXCEPTION 'Different-amount successor not created'; END IF;
 UPDATE public.invoices SET created_at=now()-interval '6 minutes',last_viewed_at=now() WHERE id=new_id;
 IF public.release_idle_sticker_hold(new_id) THEN RAISE EXCEPTION 'Viewed hold released'; END IF;
 UPDATE public.invoices SET last_viewed_at=NULL,wallet_event='paying',wallet_event_at=now()-interval '6 minutes' WHERE id=new_id;
 IF public.release_idle_sticker_hold(new_id) THEN RAISE EXCEPTION 'Wallet-progress hold released'; END IF;
END $$;
ROLLBACK;
