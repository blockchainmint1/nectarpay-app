CREATE OR REPLACE FUNCTION public.guard_pairing_code_user_writes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF NEW.consumed_at IS NOT NULL OR NEW.consumed_terminal_id IS NOT NULL THEN
    RAISE EXCEPTION 'A new pairing code must start unused.' USING ERRCODE = '42501';
  END IF;
  IF NEW.code IS NULL OR NEW.code !~ '^[A-HJ-NP-Z2-9]{6}$' THEN
    RAISE EXCEPTION 'Pairing codes are issued by NectarPay.' USING ERRCODE = '42501';
  END IF;
  -- The creator never chooses the lifetime: at most ten minutes from now.
  IF NEW.expires_at IS NULL OR NEW.expires_at > now() + interval '10 minutes' THEN
    NEW.expires_at := now() + interval '10 minutes';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_pairing_code_user_writes ON public.terminal_pairing_codes;
CREATE TRIGGER guard_pairing_code_user_writes
  BEFORE INSERT ON public.terminal_pairing_codes
  FOR EACH ROW EXECUTE FUNCTION public.guard_pairing_code_user_writes();

REVOKE ALL ON public.terminal_pairing_codes FROM PUBLIC, anon;
REVOKE UPDATE, TRUNCATE, REFERENCES, TRIGGER ON public.terminal_pairing_codes FROM authenticated;

DO $$
BEGIN
  IF has_table_privilege('anon', 'public.terminal_pairing_codes', 'SELECT')
     OR has_table_privilege('anon', 'public.terminal_pairing_codes', 'INSERT')
     OR has_any_column_privilege('anon', 'public.terminal_pairing_codes', 'UPDATE')
     OR has_any_column_privilege('authenticated', 'public.terminal_pairing_codes', 'UPDATE')
     OR NOT has_table_privilege('authenticated', 'public.terminal_pairing_codes', 'INSERT')
     OR NOT has_table_privilege('service_role', 'public.terminal_pairing_codes', 'UPDATE') THEN
    RAISE EXCEPTION 'pairing code grants are not as intended';
  END IF;
END $$;