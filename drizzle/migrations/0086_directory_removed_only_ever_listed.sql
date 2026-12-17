DO $mig$
DECLARE
  def text := pg_get_functiondef('public.get_public_directory(timestamptz)'::regprocedure);
  old_clause constant text := 'FROM base b WHERE NOT b.listed AND b.changed_at > _since';
  new_clause constant text := 'FROM base b WHERE NOT b.listed AND b.first_listed_at IS NOT NULL AND b.changed_at > _since';
BEGIN
  IF position(new_clause in def) > 0 THEN
    RETURN;
  END IF;
  IF position(old_clause in def) = 0 THEN
    RAISE EXCEPTION 'get_public_directory removed-list clause not found; refusing to change it blindly';
  END IF;
  EXECUTE replace(def, old_clause, new_clause);
END
$mig$;

DO $check$
DECLARE
  leaked int;
BEGIN
  SELECT count(*) INTO leaked
  FROM jsonb_array_elements(public.get_public_directory('2000-01-01'::timestamptz) -> 'removed') r
  JOIN public.stores s ON s.id = (r ->> 'id')::uuid
  WHERE s.first_listed_at IS NULL;
  IF leaked > 0 THEN
    RAISE EXCEPTION 'removed list still names % never-listed stores', leaked;
  END IF;
END
$check$;