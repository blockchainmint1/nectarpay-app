ALTER TABLE public.card_partners ADD COLUMN IF NOT EXISTS report_url text;

CREATE TABLE public.give_sale_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL UNIQUE REFERENCES public.invoices(id) ON DELETE CASCADE,
  attempt integer NOT NULL DEFAULT 0,
  next_retry_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  last_status integer,
  last_error text,
  last_payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX give_sale_reports_due ON public.give_sale_reports (next_retry_at) WHERE delivered_at IS NULL;
ALTER TABLE public.give_sale_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.give_sale_reports FROM anon, authenticated;
GRANT SELECT ON public.give_sale_reports TO authenticated;
CREATE POLICY "Admins read give sale reports" ON public.give_sale_reports
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.enqueue_give_sale_report()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.payment_program = 'egiving' AND NEW.status IN ('confirmed','overpaid') THEN
    INSERT INTO public.give_sale_reports (invoice_id) VALUES (NEW.id) ON CONFLICT (invoice_id) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.enqueue_give_sale_report() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER enqueue_give_sale_report AFTER INSERT OR UPDATE OF status, payment_program ON public.invoices
FOR EACH ROW EXECUTE FUNCTION public.enqueue_give_sale_report();

INSERT INTO public.give_sale_reports (invoice_id)
SELECT id FROM public.invoices
WHERE id IN ('4c437bc9-37a4-4f61-bb4c-248d5e086167','addc3586-ec34-48a1-a698-d330cddb32f7','597a28fd-e8ce-4c29-a8ce-3a5694894774','00d909bd-d415-4abd-9943-d5e611bb3a99')
  AND payment_program = 'egiving'
ON CONFLICT (invoice_id) DO NOTHING;