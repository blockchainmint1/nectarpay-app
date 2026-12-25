-- Where each Give sale's money went, for the merchant's Give page.
-- One row per paid Give sale, written by the server once it has read the
-- payment from the TEXITcoin chain: how much went to each cause, to the Give
-- program and to the store. A confirmed payment never changes, so a row is
-- written once and kept. Names are copied in so the page still reads correctly
-- after a cause is renamed or retired. No shopper details are stored here.

CREATE TABLE public.give_sale_shares (
  invoice_id uuid PRIMARY KEY REFERENCES public.invoices (id) ON DELETE CASCADE,
  store_id uuid NOT NULL REFERENCES public.stores (id) ON DELETE CASCADE,
  txid text NOT NULL CHECK (txid ~ '^[0-9a-f]{64}$'),
  paid_at timestamptz,
  -- [{ "address": text, "name": text | null, "city": text | null, "amount": number }]
  recipients jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(recipients) = 'array'),
  given_amount numeric(20, 8) NOT NULL DEFAULT 0 CHECK (given_amount >= 0),
  program_amount numeric(20, 8) NOT NULL DEFAULT 0 CHECK (program_amount >= 0),
  merchant_amount numeric(20, 8) NOT NULL DEFAULT 0 CHECK (merchant_amount >= 0),
  resolved_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX give_sale_shares_store ON public.give_sale_shares (store_id);

ALTER TABLE public.give_sale_shares ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.give_sale_shares FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.give_sale_shares TO authenticated;
GRANT ALL ON public.give_sale_shares TO service_role;

-- Same rule as the sales themselves: anyone on the store's team may read.
-- Only the server (service role) writes.
CREATE POLICY "Team members view store give shares" ON public.give_sale_shares
  FOR SELECT TO authenticated
  USING (public.store_access_level(store_id) > 0);
