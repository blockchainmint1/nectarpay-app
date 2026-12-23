CREATE TABLE public.retired_txc_deposit_addresses (
  address text PRIMARY KEY,
  user_id uuid NOT NULL,
  address_index integer,
  memo text,
  issued_at timestamptz NOT NULL,
  retired_at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL
);
CREATE INDEX retired_txc_deposit_addresses_user_id_idx ON public.retired_txc_deposit_addresses (user_id);
REVOKE ALL ON TABLE public.retired_txc_deposit_addresses FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.retired_txc_deposit_addresses TO service_role;
ALTER TABLE public.retired_txc_deposit_addresses ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Closed accounts have no access" ON public.retired_txc_deposit_addresses
  AS RESTRICTIVE FOR ALL TO authenticated
  USING ((select public.is_active_caller()))
  WITH CHECK ((select public.is_active_caller()));

DO $$
BEGIN
  IF has_table_privilege('anon', 'public.retired_txc_deposit_addresses', 'SELECT')
     OR has_table_privilege('authenticated', 'public.retired_txc_deposit_addresses', 'SELECT')
     OR has_table_privilege('anon', 'public.retired_txc_deposit_addresses', 'INSERT')
     OR has_table_privilege('authenticated', 'public.retired_txc_deposit_addresses', 'INSERT')
     OR has_table_privilege('authenticated', 'public.retired_txc_deposit_addresses', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.retired_txc_deposit_addresses', 'DELETE') THEN
    RAISE EXCEPTION 'retired_txc_deposit_addresses must be service-role only';
  END IF;
END $$;