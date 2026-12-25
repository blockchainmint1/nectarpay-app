-- Where each Give sale's money went, for the merchant's Give page.
--
-- give_sale_shares holds one row per paid Give sale. A row is created the
-- moment the sale is paid (trigger below; past sales are added once at the
-- end of this file) and starts as 'waiting'. A background job then reads the
-- sale's payment from the TEXITcoin chain and, when the payment is a Give
-- split that adds up to the sale, fills in the amounts and marks the row
-- 'resolved'. A sale that cannot be read is retried later on its own
-- schedule; one that keeps failing is marked 'review'. A resolved row is
-- final: a confirmed payment never changes.
--
-- paid_at is the one time basis for the page: when the sale became paid. It
-- is set once and never changed. Names of causes are copied in so the page
-- still reads correctly after a cause is renamed or retired. No shopper
-- details are stored here.

CREATE TABLE public.give_sale_shares (
  invoice_id uuid PRIMARY KEY REFERENCES public.invoices (id) ON DELETE CASCADE,
  store_id uuid NOT NULL REFERENCES public.stores (id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'resolved', 'review')),
  paid_at timestamptz NOT NULL DEFAULT now(),
  txid text CHECK (txid ~ '^[0-9a-f]{64}$'),
  -- [{ "address": text, "name": text | null, "city": text | null, "amount": number }]
  recipients jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(recipients) = 'array'),
  given_amount numeric(20, 8) NOT NULL DEFAULT 0 CHECK (given_amount >= 0),
  program_amount numeric(20, 8) NOT NULL DEFAULT 0 CHECK (program_amount >= 0),
  merchant_amount numeric(20, 8) NOT NULL DEFAULT 0 CHECK (merchant_amount >= 0),
  attempts integer NOT NULL DEFAULT 0,
  next_try_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  last_error text,
  last_tried_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'resolved' OR (txid IS NOT NULL AND resolved_at IS NOT NULL))
);

CREATE INDEX give_sale_shares_store_paid ON public.give_sale_shares (store_id, paid_at DESC, invoice_id);
CREATE INDEX give_sale_shares_paid ON public.give_sale_shares (paid_at DESC, invoice_id);
CREATE INDEX give_sale_shares_due ON public.give_sale_shares (next_try_at, invoice_id) WHERE status <> 'resolved';

ALTER TABLE public.give_sale_shares ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.give_sale_shares FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.give_sale_shares TO authenticated;
GRANT ALL ON public.give_sale_shares TO service_role;

-- Same rule as the sales themselves: anyone on the store's team may read.
-- Only the server (service role) writes.
CREATE POLICY "Team members view store give shares" ON public.give_sale_shares
  FOR SELECT TO authenticated
  USING (public.store_access_level(store_id) > 0);

-- Queue a sale the moment it is a paid Give sale.
CREATE OR REPLACE FUNCTION public.enqueue_give_sale_share()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.payment_program = 'egiving' AND NEW.status IN ('confirmed', 'overpaid') THEN
    INSERT INTO public.give_sale_shares (invoice_id, store_id) VALUES (NEW.id, NEW.store_id)
    ON CONFLICT (invoice_id) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.enqueue_give_sale_share() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER enqueue_give_sale_share AFTER INSERT OR UPDATE OF status, payment_program ON public.invoices
FOR EACH ROW EXECUTE FUNCTION public.enqueue_give_sale_share();

-- Hand out sales that are due to be read, each to one worker only. A sale is
-- due when its next_try_at has passed and no other worker took it in the last
-- two minutes. Due sales are handed out oldest-due first, so a sale that keeps
-- failing (and is pushed back each time) cannot hold up the ones behind it.
-- With _invoice_ids, only those sales are considered.
CREATE OR REPLACE FUNCTION public.claim_give_sale_shares(_limit integer, _invoice_ids uuid[] DEFAULT NULL)
RETURNS TABLE (invoice_id uuid, attempts integer)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH due AS (
    SELECT s.invoice_id FROM public.give_sale_shares s
    WHERE s.status <> 'resolved'
      AND s.next_try_at <= now()
      AND (s.claimed_at IS NULL OR s.claimed_at < now() - interval '2 minutes')
      AND (_invoice_ids IS NULL OR s.invoice_id = ANY (_invoice_ids))
    ORDER BY s.next_try_at, s.invoice_id
    LIMIT greatest(0, least(coalesce(_limit, 0), 50))
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.give_sale_shares s
     SET claimed_at = now(), attempts = s.attempts + 1, last_tried_at = now()
    FROM due WHERE s.invoice_id = due.invoice_id
  RETURNING s.invoice_id, s.attempts;
$$;
REVOKE EXECUTE ON FUNCTION public.claim_give_sale_shares(integer, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_give_sale_shares(integer, uuid[]) TO service_role;

-- Totals for the Give page over every sale in the filter. Runs as the caller,
-- so the store-team rules on invoices and give_sale_shares decide what counts.
CREATE OR REPLACE FUNCTION public.give_overview(_from timestamptz DEFAULT NULL, _store uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH sales AS (
    SELECT s.invoice_id, s.status, s.paid_at, s.recipients, s.given_amount, s.program_amount, s.merchant_amount,
           i.fiat_amount, upper(coalesce(i.fiat_currency, 'USD')) AS currency
      FROM public.give_sale_shares s
      JOIN public.invoices i ON i.id = s.invoice_id
     WHERE i.payment_program = 'egiving' AND i.status IN ('confirmed', 'overpaid')
       AND (_from IS NULL OR s.paid_at >= _from)
       -- Look only in the chosen store, or else in the stores this caller can
       -- see (by the stores table's own access rule). This narrows the search so
       -- its cost follows the caller's own sales, not everyone's; row security
       -- on both tables still decides what is returned.
       AND s.store_id = ANY (CASE WHEN _store IS NOT NULL THEN ARRAY[_store]
                                  ELSE ARRAY(SELECT st.id FROM public.stores st) END)
  ), causes AS (
    SELECT r ->> 'address' AS address,
           (array_agg(r ->> 'name' ORDER BY s.paid_at DESC, s.invoice_id) FILTER (WHERE coalesce(r ->> 'name', '') <> ''))[1] AS name,
           (array_agg(r ->> 'city' ORDER BY s.paid_at DESC, s.invoice_id) FILTER (WHERE coalesce(r ->> 'city', '') <> ''))[1] AS city,
           count(DISTINCT s.invoice_id) AS sales,
           sum((r ->> 'amount')::numeric) AS amount
      FROM sales s, jsonb_array_elements(s.recipients) r
     WHERE s.status = 'resolved'
     GROUP BY 1
  ), gross AS (
    SELECT currency, count(*) AS sales, sum(fiat_amount) AS amount FROM sales GROUP BY 1
  )
  SELECT jsonb_build_object(
    'sales', (SELECT count(*) FROM sales),
    'resolved', (SELECT count(*) FROM sales WHERE status = 'resolved'),
    'waiting', (SELECT count(*) FROM sales WHERE status = 'waiting'),
    'review', (SELECT count(*) FROM sales WHERE status = 'review'),
    'gross', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', currency, 'sales', sales, 'amount', amount) ORDER BY amount DESC, currency) FROM gross), '[]'::jsonb),
    'given', coalesce((SELECT sum(given_amount) FROM sales WHERE status = 'resolved'), 0),
    'program', coalesce((SELECT sum(program_amount) FROM sales WHERE status = 'resolved'), 0),
    'received', coalesce((SELECT sum(merchant_amount) FROM sales WHERE status = 'resolved'), 0),
    'causes', coalesce((SELECT jsonb_agg(jsonb_build_object('address', address, 'name', name, 'city', city, 'sales', sales, 'amount', amount) ORDER BY amount DESC, address) FROM causes), '[]'::jsonb)
  );
$$;
REVOKE EXECUTE ON FUNCTION public.give_overview(timestamptz, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.give_overview(timestamptz, uuid) TO authenticated, service_role;

-- The reader looks up the name a cause had when its sale was reported, which is
-- kept in give_sale_reports. Make sure the server's own role can read it (a
-- database built from migrations alone did not have this; a restored one does).
GRANT SELECT ON public.give_sale_reports TO service_role;

-- Past sales: queue every Give sale that is already paid. Its paid time is the
-- time its first payment was confirmed, or else when the sale was last updated.
INSERT INTO public.give_sale_shares (invoice_id, store_id, paid_at)
SELECT i.id, i.store_id,
       coalesce((SELECT min(t.confirmed_at) FROM public.transactions t WHERE t.invoice_id = i.id), i.updated_at, i.created_at)
  FROM public.invoices i
 WHERE i.payment_program = 'egiving' AND i.status IN ('confirmed', 'overpaid')
ON CONFLICT (invoice_id) DO NOTHING;
