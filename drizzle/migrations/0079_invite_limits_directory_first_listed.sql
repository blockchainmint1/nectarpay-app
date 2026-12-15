-- A. Team invitation daily limits (server-only, atomic)
CREATE TABLE IF NOT EXISTS public.store_invite_daily (
  scope text NOT NULL CHECK (scope IN ('store','inviter')),
  subject_id uuid NOT NULL,
  day date NOT NULL,
  sent integer NOT NULL DEFAULT 0,
  PRIMARY KEY (scope, subject_id, day)
);
GRANT ALL ON public.store_invite_daily TO service_role;
ALTER TABLE public.store_invite_daily ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Closed accounts have no access" ON public.store_invite_daily AS RESTRICTIVE FOR ALL TO authenticated
  USING ((select public.is_active_caller())) WITH CHECK ((select public.is_active_caller()));

-- One combined invitation counts once for the inviter and once for each store.
-- Every counter is locked and checked before any is raised, so a refusal changes nothing.
CREATE OR REPLACE FUNCTION public.store_invite_quota_hit(_inviter uuid, _store_ids uuid[])
RETURNS TABLE(allowed boolean, reason text, cap integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  today date := (now() AT TIME ZONE 'utc')::date;
  ids uuid[]; sid uuid; c integer; n integer; inviter_cap integer; is_admin boolean;
  u_created timestamptz; u_confirmed timestamptz;
BEGIN
  SELECT array_agg(DISTINCT x ORDER BY x) INTO ids FROM unnest(_store_ids) x WHERE x IS NOT NULL;
  IF _inviter IS NULL OR ids IS NULL OR NOT public.is_active_user(_inviter) THEN
    RETURN QUERY SELECT false, 'unavailable'::text, 0; RETURN;
  END IF;
  SELECT u.created_at, u.email_confirmed_at INTO u_created, u_confirmed FROM auth.users u WHERE u.id = _inviter;
  IF NOT FOUND THEN RETURN QUERY SELECT false, 'unavailable'::text, 0; RETURN; END IF;
  is_admin := EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _inviter AND r.role = 'admin' AND r.revoked_at IS NULL);
  inviter_cap := CASE WHEN u_created > now() - interval '7 days' OR u_confirmed IS NULL THEN 5 ELSE 20 END;

  FOREACH sid IN ARRAY ids LOOP
    c := NULL;
    SELECT CASE WHEN s.created_at > now() - interval '7 days' THEN 10 ELSE 50 END INTO c
      FROM public.stores s WHERE s.id = sid AND s.deactivated_at IS NULL;
    IF c IS NULL THEN RETURN QUERY SELECT false, 'unavailable'::text, 0; RETURN; END IF;
    INSERT INTO public.store_invite_daily(scope, subject_id, day) VALUES ('store', sid, today) ON CONFLICT DO NOTHING;
    SELECT d.sent INTO n FROM public.store_invite_daily d WHERE d.scope = 'store' AND d.subject_id = sid AND d.day = today FOR UPDATE;
    IF n >= c THEN RETURN QUERY SELECT false, 'store'::text, c; RETURN; END IF;
  END LOOP;

  IF NOT is_admin THEN
    INSERT INTO public.store_invite_daily(scope, subject_id, day) VALUES ('inviter', _inviter, today) ON CONFLICT DO NOTHING;
    SELECT d.sent INTO n FROM public.store_invite_daily d WHERE d.scope = 'inviter' AND d.subject_id = _inviter AND d.day = today FOR UPDATE;
    IF n >= inviter_cap THEN RETURN QUERY SELECT false, 'inviter'::text, inviter_cap; RETURN; END IF;
    UPDATE public.store_invite_daily d SET sent = d.sent + 1 WHERE d.scope = 'inviter' AND d.subject_id = _inviter AND d.day = today;
  END IF;
  UPDATE public.store_invite_daily d SET sent = d.sent + 1 WHERE d.scope = 'store' AND d.subject_id = ANY(ids) AND d.day = today;
  RETURN QUERY SELECT true, 'ok'::text, inviter_cap;
END $$;
REVOKE ALL ON FUNCTION public.store_invite_quota_hit(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_invite_quota_hit(uuid, uuid[]) TO service_role;

-- B. Directory: remember when a store first became publicly listed (recorded from now on)
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS first_listed_at timestamptz;
COMMENT ON COLUMN public.stores.first_listed_at IS 'First moment the store appeared in the public directory. Recorded going forward from 2026-12-15; earlier history is unknown.';

CREATE OR REPLACE FUNCTION public.stores_mark_first_listed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND current_user IN ('authenticated', 'anon') THEN
    NEW.first_listed_at := OLD.first_listed_at;
  END IF;
  IF NEW.first_listed_at IS NULL AND NEW.listing_visibility <> 'hidden' AND NEW.deactivated_at IS NULL
     AND EXISTS (SELECT 1 FROM public.chain_configs w WHERE w.store_id = NEW.id AND w.enabled AND w.chain::text <> 'lightning') THEN
    NEW.first_listed_at := now();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.stores_mark_first_listed() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS stores_mark_first_listed ON public.stores;
CREATE TRIGGER stores_mark_first_listed BEFORE INSERT OR UPDATE ON public.stores
  FOR EACH ROW EXECUTE FUNCTION public.stores_mark_first_listed();

CREATE OR REPLACE FUNCTION public.chain_configs_mark_first_listed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.enabled AND NEW.chain::text <> 'lightning' THEN
    UPDATE public.stores SET first_listed_at = now()
     WHERE id = NEW.store_id AND first_listed_at IS NULL AND listing_visibility <> 'hidden' AND deactivated_at IS NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.chain_configs_mark_first_listed() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS chain_configs_mark_first_listed ON public.chain_configs;
CREATE TRIGGER chain_configs_mark_first_listed AFTER INSERT OR UPDATE OF enabled ON public.chain_configs
  FOR EACH ROW EXECUTE FUNCTION public.chain_configs_mark_first_listed();

-- Stores listed right now are known to be listed as of this change.
UPDATE public.stores s SET first_listed_at = now()
 WHERE s.first_listed_at IS NULL AND s.listing_visibility <> 'hidden' AND s.deactivated_at IS NULL
   AND EXISTS (SELECT 1 FROM public.chain_configs w WHERE w.store_id = s.id AND w.enabled AND w.chain::text <> 'lightning');

-- C. Directory removals no longer say why a store left (closed vs unlisted)
CREATE OR REPLACE FUNCTION public.get_public_directory(_since timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH base AS (
    SELECT s.*,
      GREATEST(s.updated_at, COALESCE((SELECT max(c.updated_at) FROM public.chain_configs c WHERE c.store_id = s.id), s.updated_at)) AS changed_at,
      (s.listing_visibility <> 'hidden' AND s.deactivated_at IS NULL
        AND EXISTS (SELECT 1 FROM public.chain_configs w
                    WHERE w.store_id = s.id AND w.enabled AND w.chain::text <> 'lightning')) AS listed,
      (s.listing_visibility = 'full') AS is_full,
      (s.listing_visibility = 'full' AND s.business_presence <> 'online') AS show_place
    FROM public.stores s
  ),
  coins AS (
    SELECT c.store_id,
      array(SELECT DISTINCT x FROM unnest(array_agg(upper(c.chain::text)) || COALESCE(array_agg(u) FILTER (WHERE u IS NOT NULL), '{}')) x ORDER BY x) AS list
    FROM public.chain_configs c
    LEFT JOIN LATERAL unnest(COALESCE(c.stables, '{}')) u ON true
    WHERE c.enabled AND c.chain::text <> 'lightning'
    GROUP BY c.store_id
  ),
  term AS (
    SELECT DISTINCT ON (store_id) store_id, last_seen_lat, last_seen_lng, last_seen_city, last_seen_country
    FROM public.terminals
    WHERE revoked_at IS NULL AND last_seen_at > now() - interval '30 days'
    ORDER BY store_id, last_seen_at DESC NULLS LAST
  )
  SELECT jsonb_build_object(
    'generated_at', now(),
    'since', _since,
    'stores', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', b.id,
        'slug', CASE WHEN b.is_full THEN b.url_slug END,
        'listing', CASE WHEN b.is_full AND b.business_presence = 'online' THEN 'online' ELSE b.listing_visibility END,
        'status', 'live',
        'name', CASE WHEN b.is_full THEN b.name END,
        'category', b.business_category,
        'description', CASE WHEN b.is_full THEN b.business_description END,
        'logo_url', CASE WHEN b.is_full THEN b.business_logo_url END,
        'presence', b.business_presence,
        'address', jsonb_build_object(
          'street', CASE WHEN b.show_place THEN b.business_address END,
          'city', CASE WHEN b.is_full AND NOT b.show_place THEN b.business_city ELSE COALESCE(b.business_city, t.last_seen_city) END,
          'region', b.business_region,
          'postal_code', CASE WHEN b.show_place THEN b.business_postal_code END,
          'country', COALESCE(b.business_country, t.last_seen_country)
        ),
        'location', CASE
          WHEN b.is_full AND NOT b.show_place THEN NULL
          WHEN COALESCE(b.business_lat, t.last_seen_lat) IS NULL THEN NULL
          ELSE jsonb_build_object(
            'lat', CASE WHEN b.is_full THEN COALESCE(b.business_lat, t.last_seen_lat) ELSE round(COALESCE(b.business_lat, t.last_seen_lat)::numeric, 1) END,
            'lng', CASE WHEN b.is_full THEN COALESCE(b.business_lng, t.last_seen_lng) ELSE round(COALESCE(b.business_lng, t.last_seen_lng)::numeric, 1) END,
            'precision', CASE WHEN b.is_full THEN 'exact' ELSE 'city' END
          ) END,
        'phone', CASE WHEN b.is_full THEN b.business_phone END,
        'website', CASE WHEN b.is_full THEN b.website END,
        'hours', CASE WHEN b.is_full THEN b.business_hours END,
        'accepts', COALESCE(to_jsonb(co.list), '[]'::jsonb),
        'egiving', jsonb_build_object('accepted', COALESCE(b.egiving_enabled, false) AND 'TSD' = ANY(COALESCE(co.list, '{}')), 'discount_pct', CASE WHEN COALESCE(b.egiving_enabled, false) AND 'TSD' = ANY(COALESCE(co.list, '{}')) THEN b.egiving_discount_pct END),
        'updated_at', b.changed_at
      ) ORDER BY b.changed_at DESC)
      FROM base b
      LEFT JOIN coins co ON co.store_id = b.id
      LEFT JOIN term t ON t.store_id = b.id
      WHERE b.listed AND (_since IS NULL OR b.changed_at > _since)
    ), '[]'::jsonb),
    'removed', CASE WHEN _since IS NULL THEN '[]'::jsonb ELSE COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', b.id, 'status', 'removed', 'removed_at', b.changed_at))
      FROM base b WHERE NOT b.listed AND b.changed_at > _since
    ), '[]'::jsonb) END
  );
$function$;
