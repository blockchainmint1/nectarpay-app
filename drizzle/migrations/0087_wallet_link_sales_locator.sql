CREATE TABLE public.wallet_link_sales_nonces (
  nonce_hash text PRIMARY KEY CHECK (nonce_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE public.wallet_link_sales_nonces FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.wallet_link_sales_nonces TO service_role;
ALTER TABLE public.wallet_link_sales_nonces ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Closed accounts have no access" ON public.wallet_link_sales_nonces
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((select public.is_active_caller()))
  WITH CHECK ((select public.is_active_caller()));

CREATE OR REPLACE FUNCTION public.claim_wallet_link_sales_nonce(_nonce_hash text, _expires_at timestamptz)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  claimed boolean;
BEGIN
  IF _nonce_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid nonce hash';
  END IF;
  INSERT INTO public.wallet_link_sales_nonces (nonce_hash, expires_at)
  VALUES (_nonce_hash, _expires_at)
  ON CONFLICT (nonce_hash) DO NOTHING
  RETURNING true INTO claimed;
  IF random() < 0.02 THEN
    DELETE FROM public.wallet_link_sales_nonces
    WHERE expires_at < now() - interval '1 day';
  END IF;
  RETURN coalesce(claimed, false);
END $$;
REVOKE ALL ON FUNCTION public.claim_wallet_link_sales_nonce(text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_wallet_link_sales_nonce(text, timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.wallet_link_sales_for_addresses(
  _store_id uuid,
  _chains text[],
  _addresses text[],
  _evm boolean DEFAULT false
)
RETURNS TABLE (paid_count bigint, highest_paid_index integer, highest_paid_address text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH paid AS (
    SELECT i.address, coalesce(i.address_index, 0) AS address_index
    FROM public.invoices i
    WHERE i.store_id = _store_id
      AND i.chain::text = ANY(_chains)
      AND (
        i.address = ANY(_addresses)
        OR (_evm AND lower(i.address) = ANY(ARRAY(SELECT lower(a) FROM unnest(_addresses) AS a)))
      )
      AND (
        i.status IN ('detected', 'underpaid', 'confirmed', 'overpaid')
        OR EXISTS (SELECT 1 FROM public.transactions t WHERE t.invoice_id = i.id)
      )
  ), highest AS (
    SELECT p.address, p.address_index
    FROM paid p
    WHERE p.address_index = (SELECT max(p2.address_index) FROM paid p2)
    ORDER BY p.address
    LIMIT 1
  )
  SELECT
    (SELECT count(*) FROM paid) AS paid_count,
    (SELECT h.address_index FROM highest h) AS highest_paid_index,
    (SELECT h.address FROM highest h) AS highest_paid_address;
$$;
REVOKE ALL ON FUNCTION public.wallet_link_sales_for_addresses(uuid, text[], text[], boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_link_sales_for_addresses(uuid, text[], text[], boolean) TO service_role;

COMMENT ON TABLE public.wallet_link_sales_nonces IS 'Server-only single-use hashes for signed BeeKeeper sales-locator requests; raw nonces and identity addresses are not stored.';
COMMENT ON FUNCTION public.wallet_link_sales_for_addresses(uuid, text[], text[], boolean) IS 'Aggregates only sales paid to addresses freshly derived from the currently linked wallet key. Includes any sale with a recorded transaction, including late payments. Never returns invoice, customer, amount or transaction fields.';

DO $check$
BEGIN
  IF has_table_privilege('anon', 'public.wallet_link_sales_nonces', 'SELECT')
     OR has_table_privilege('authenticated', 'public.wallet_link_sales_nonces', 'SELECT') THEN
    RAISE EXCEPTION 'wallet sales nonces must remain server-only';
  END IF;
  IF has_function_privilege('anon', 'public.wallet_link_sales_for_addresses(uuid,text[],text[],boolean)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.wallet_link_sales_for_addresses(uuid,text[],text[],boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'wallet sales aggregation must remain server-only';
  END IF;
END
$check$;