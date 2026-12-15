CREATE OR REPLACE FUNCTION public.count_paid_invoice_usage()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE owner uuid; ps timestamptz := date_trunc('month', now());
BEGIN
  IF NEW.status NOT IN ('confirmed','overpaid') OR (TG_OP='UPDATE' AND OLD.status IN ('confirmed','overpaid')) THEN RETURN NEW; END IF;
  SELECT owner_id INTO owner FROM public.stores WHERE id = NEW.store_id;
  IF owner IS NULL THEN RETURN NEW; END IF;
  INSERT INTO public.usage_counters(user_id, period_start, period_end, invoice_count, volume_usd)
  VALUES (owner, ps, ps + interval '1 month', 1, CASE WHEN upper(coalesce(NEW.fiat_currency,''))='USD' THEN coalesce(NEW.fiat_amount,0) ELSE 0 END)
  ON CONFLICT (user_id, period_start) DO UPDATE SET
    invoice_count = usage_counters.invoice_count + 1,
    volume_usd = usage_counters.volume_usd + excluded.volume_usd,
    updated_at = now();
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.count_paid_invoice_usage() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS invoices_count_paid_usage ON public.invoices;
CREATE TRIGGER invoices_count_paid_usage AFTER INSERT OR UPDATE OF status ON public.invoices
FOR EACH ROW EXECUTE FUNCTION public.count_paid_invoice_usage();

CREATE OR REPLACE FUNCTION public.enforce_plan_limit_on_invoice()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE owner uuid;
BEGIN
  SELECT owner_id INTO owner FROM public.stores WHERE id = NEW.store_id;
  IF owner IS NULL THEN RETURN NEW; END IF;
  -- Admin-managed stores (Fast Start starters) keep working.
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = owner AND role = 'admin') THEN RETURN NEW; END IF;
  IF NOT public.is_subscription_active(owner) THEN
    RAISE EXCEPTION 'This store has reached its NectarPay plan limit, so new sales are paused. The store owner can upgrade under Billing.'
      USING ERRCODE = 'P0402';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.enforce_plan_limit_on_invoice() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS invoices_enforce_plan_limit ON public.invoices;
CREATE TRIGGER invoices_enforce_plan_limit BEFORE INSERT ON public.invoices
FOR EACH ROW EXECUTE FUNCTION public.enforce_plan_limit_on_invoice();

-- Backfill this month from existing paid sales.
INSERT INTO public.usage_counters(user_id, period_start, period_end, invoice_count, volume_usd)
SELECT s.owner_id, date_trunc('month', now()), date_trunc('month', now()) + interval '1 month', count(*),
       coalesce(sum(i.fiat_amount) FILTER (WHERE upper(coalesce(i.fiat_currency,''))='USD'),0)
FROM public.invoices i JOIN public.stores s ON s.id = i.store_id
WHERE i.status IN ('confirmed','overpaid') AND i.created_at >= date_trunc('month', now())
GROUP BY s.owner_id
ON CONFLICT (user_id, period_start) DO UPDATE SET invoice_count = excluded.invoice_count, volume_usd = excluded.volume_usd, updated_at = now();