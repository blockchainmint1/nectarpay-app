CREATE OR REPLACE FUNCTION public.donation_removal_stats(_snapshot jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 WITH known AS (
  -- Age the organization identity, not its current destination: rotating an
  -- established address must not make the organization new for 24 hours.
  -- Added events are authoritative; legacy identities fall back to created_at.
  SELECT coalesce(lower(nullif(r.slug,'')),r.address) AS identity,
   min(coalesce((SELECT min(e.created_at) FROM public.security_events e
    WHERE e.kind='donation_feed_changed' AND e.detail->>'action'='added'
     AND (lower(nullif(e.detail->>'slug',''))=lower(nullif(r.slug,''))
      OR e.detail->>'new_address'=r.address)),r.created_at)) AS first_seen
  FROM public.egiving_recipients r WHERE r.kind='church' AND NOT r.blocked
  GROUP BY coalesce(lower(nullif(r.slug,'')),r.address)
 ), established AS (
  SELECT r.*,k.identity FROM public.egiving_recipients r JOIN known k
   ON k.identity=coalesce(lower(nullif(r.slug,'')),r.address)
  WHERE r.kind='church' AND r.active AND NOT r.blocked
   AND k.first_seen<=now()-interval '24 hours'
 ), proposed AS (
  SELECT DISTINCT r.identity FROM established r
  WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(_snapshot->'institutions') x
   WHERE (lower(x->>'slug')=lower(r.slug) OR x->>'donation_address'=r.address)
    AND (x->>'active')::boolean)
 ), removal_history AS (
  SELECT k.identity,coalesce((e.detail->>'review_approved')::boolean,false) AS approved
  FROM public.security_events e JOIN known k
   ON k.identity=coalesce(lower(nullif(e.detail->>'slug','')),
    (SELECT lower(nullif(r.slug,'')) FROM public.egiving_recipients r
     WHERE r.address=e.detail->>'old_address'),e.detail->>'old_address')
  WHERE e.kind='donation_feed_changed' AND e.detail->>'action'='deactivated'
   AND e.created_at>now()-interval '24 hours' AND e.created_at<=now()
   AND coalesce((e.detail->>'counted_removal')::boolean,true)
   AND k.first_seen<=now()-interval '24 hours'
 ), recent AS (
  SELECT DISTINCT identity FROM removal_history WHERE NOT approved
 ), totals AS (
  SELECT (SELECT count(DISTINCT identity) FROM established)::integer AS active_total,
   (SELECT count(*) FROM proposed)::integer AS removed,
   (SELECT count(*) FROM (SELECT identity FROM recent UNION SELECT identity FROM proposed) u)::integer AS rolling_removed,
   -- Reconstruct from durable established identities instead of trusting old
   -- baseline_total events, which may already include recent additions.
   -- Approved removals remain in the census but never spend the removal budget.
   (SELECT count(*) FROM (SELECT identity FROM established UNION SELECT identity FROM removal_history) u)::integer AS baseline
 )
 SELECT jsonb_build_object('current_removed_count',removed,'rolling_removed_count',rolling_removed,'baseline_total',baseline,
  'requires_review',removed>0 AND (removed*2>active_total OR rolling_removed*2>baseline)) FROM totals
$$;
REVOKE ALL ON FUNCTION public.donation_removal_stats(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.donation_removal_stats(jsonb) TO service_role;
COMMENT ON FUNCTION public.donation_removal_stats(jsonb) IS 'Established-identity removal budget: new organizations cannot inflate either side for 24 hours; historical baseline totals are not trusted. Called under the serialized donation feed lock.';