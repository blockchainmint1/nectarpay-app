-- Snapshot application holds hme_give_sync's row lock throughout the check and writes.
CREATE OR REPLACE FUNCTION public.donation_removal_stats(_snapshot jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 WITH current_active AS (
  SELECT r.* FROM public.egiving_recipients r WHERE r.kind='church' AND r.active AND NOT r.blocked
 ), proposed AS (
  SELECT coalesce(lower(r.slug),r.address) AS identity FROM current_active r
  WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(_snapshot->'institutions') x
   WHERE (lower(x->>'slug')=lower(r.slug) OR x->>'donation_address'=r.address) AND (x->>'active')::boolean)
 ), recent AS (
  SELECT e.id,e.created_at,coalesce(lower(nullif(e.detail->>'slug','')),e.detail->>'old_address') AS identity,
   (e.detail->>'baseline_total')::integer AS baseline_total
  FROM public.security_events e
  WHERE e.kind='donation_feed_changed' AND e.detail->>'action'='deactivated'
   AND e.created_at>now()-interval '24 hours' AND e.created_at<=now()
   AND coalesce((e.detail->>'review_approved')::boolean,false)=false
   AND coalesce((e.detail->>'counted_removal')::boolean,true)
 ), totals AS (
  SELECT (SELECT count(*) FROM current_active)::integer AS active_total,
   (SELECT count(DISTINCT identity) FROM proposed)::integer AS removed,
   (SELECT count(*) FROM (SELECT identity FROM recent WHERE identity IS NOT NULL UNION SELECT identity FROM proposed) u)::integer AS rolling_removed,
   coalesce((SELECT baseline_total FROM recent ORDER BY created_at,id LIMIT 1),
    (SELECT count(*) FROM current_active)+(SELECT count(DISTINCT identity) FROM recent WHERE identity IS NOT NULL))::integer AS baseline
 )
 SELECT jsonb_build_object('current_removed_count',removed,'rolling_removed_count',rolling_removed,'baseline_total',baseline,
  'requires_review',removed>0 AND (removed*2>active_total OR rolling_removed*2>baseline)) FROM totals
$$;
REVOKE ALL ON FUNCTION public.donation_removal_stats(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.donation_removal_stats(jsonb) TO service_role;
CREATE INDEX IF NOT EXISTS security_events_donation_removals_idx ON public.security_events(created_at)
 WHERE kind='donation_feed_changed' AND detail->>'action'='deactivated';
CREATE OR REPLACE FUNCTION public.apply_nectargive_snapshot(_snapshot jsonb, _approved boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE state public.hme_give_sync%ROWTYPE; item jsonb; prev public.egiving_recipients%ROWTYPE; dest text; issued timestamptz; active_total int; removed int; rid uuid; local_block boolean; removal_stats jsonb;
BEGIN
 SELECT * INTO state FROM public.hme_give_sync WHERE id=1 FOR UPDATE;
 issued:=(_snapshot->>'sent_at')::timestamptz;
 IF issued>now()+interval '5 minutes' THEN RAISE EXCEPTION 'Snapshot timestamp is in the future'; END IF;
 IF NOT _approved AND state.last_issued_at IS NOT NULL AND issued<=state.last_issued_at THEN RETURN jsonb_build_object('ok',false,'error','Snapshot is stale or repeated','status',409); END IF;
 IF _approved AND issued IS DISTINCT FROM state.last_issued_at THEN RAISE EXCEPTION 'Review has been superseded by a newer snapshot'; END IF;
 SELECT count(*) INTO active_total FROM public.egiving_recipients WHERE kind='church' AND active AND NOT blocked;
 SELECT count(*) INTO removed FROM public.egiving_recipients r WHERE r.kind='church' AND r.active AND NOT r.blocked AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(_snapshot->'institutions') x WHERE (lower(x->>'slug')=lower(r.slug) OR x->>'donation_address'=r.address) AND (x->>'active')::boolean);
 removal_stats:=public.donation_removal_stats(_snapshot);
 IF NOT _approved THEN UPDATE public.egiving_sync_reviews SET status='superseded',reviewed_at=now() WHERE status='pending'; END IF;
 IF NOT _approved AND (removal_stats->>'requires_review')::boolean THEN
  INSERT INTO public.egiving_sync_reviews(snapshot,sent_at) VALUES(_snapshot,issued) RETURNING id INTO rid;
  UPDATE public.hme_give_sync SET last_issued_at=issued,last_attempt_at=now(),last_error='Donation-list removals await Admin → Give approval' WHERE id=1;
  INSERT INTO public.security_events(kind,detail) VALUES('donation_feed_changed',jsonb_build_object('action','list_removal_pending','review_id',rid,'removed_count',removed,'rolling_removed_count',removal_stats->'rolling_removed_count','baseline_total',removal_stats->'baseline_total','window_hours',24));
  RETURN jsonb_build_object('ok',true,'count',jsonb_array_length(_snapshot->'institutions'),'pending_review',true,'review_id',rid);
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(_snapshot->'institutions') LOOP
  dest:=item->>'donation_address';
  IF dest='TnrA8dWd4eYZekRVHXZjmwMznEDsVGdpsg' OR EXISTS(SELECT 1 FROM public.egiving_recipients WHERE address=dest AND kind='program') THEN RAISE EXCEPTION 'Fixed program address cannot be changed'; END IF;
  IF EXISTS(SELECT 1 FROM public.egiving_recipients WHERE address=dest AND slug IS NOT NULL AND lower(slug)<>lower(item->>'slug')) THEN RAISE EXCEPTION 'Address already belongs to a different institution'; END IF;
  SELECT * INTO prev FROM public.egiving_recipients WHERE kind='church' AND lower(slug)=lower(item->>'slug') ORDER BY active DESC, synced_at DESC NULLS LAST, created_at DESC LIMIT 1;
  SELECT coalesce(bool_or(blocked),false) INTO local_block FROM public.egiving_recipients WHERE address=dest OR (kind='church' AND lower(slug)=lower(item->>'slug'));
  IF prev.address IS NOT NULL AND dest IS NOT NULL AND dest<>prev.address AND (item->>'active')::boolean THEN
   IF prev.pending_address IS DISTINCT FROM dest THEN
    UPDATE public.egiving_recipients SET pending_address=dest,pending_payload=item,pending_activates_at=now()+interval '4 hours',synced_at=now() WHERE address=prev.address;
    INSERT INTO public.security_events(kind,detail) VALUES('donation_feed_changed',jsonb_build_object('action','address_change_pending','slug',item->>'slug','old_address',prev.address,'new_address',dest,'activates_at',now()+interval '4 hours'));
   ELSE UPDATE public.egiving_recipients SET pending_payload=item,synced_at=now() WHERE address=prev.address; END IF;
   UPDATE public.egiving_recipients SET name=item->>'name',category=item->>'category',page_url=item->>'page_url',give_url=item->>'give_url',website=item->>'website',logo_url=item->>'logo_url',coin_id=item->>'coin_id' WHERE address=prev.address;
   CONTINUE;
  END IF;
  IF prev.pending_address IS NOT NULL THEN
   UPDATE public.egiving_recipients SET pending_address=NULL,pending_payload=NULL,pending_activates_at=NULL WHERE address=prev.address;
   INSERT INTO public.security_events(kind,detail) VALUES('donation_feed_changed',jsonb_build_object('action','address_change_cancelled','slug',prev.slug,'old_address',prev.address,'new_address',prev.pending_address));
  END IF;
  IF dest IS NULL THEN CONTINUE; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.egiving_recipients WHERE address=dest) THEN
   INSERT INTO public.security_events(kind,detail) VALUES('donation_feed_changed',jsonb_build_object('action','added','slug',item->>'slug','name',item->>'name','new_address',dest,'active',(item->>'active')::boolean AND NOT local_block));
  END IF;
  IF prev.active AND NOT (item->>'active')::boolean THEN INSERT INTO public.security_events(kind,detail) VALUES('donation_feed_changed',jsonb_build_object('action','deactivated','slug',prev.slug,'old_address',prev.address,'baseline_total',active_total,'review_approved',_approved,'counted_removal',NOT prev.blocked)); END IF;
  INSERT INTO public.egiving_recipients(address,kind,name,slug,category,active,blocked,source,synced_at,page_url,give_url,coin_id,website,logo_url,retired_at) VALUES(dest,'church',item->>'name',item->>'slug',item->>'category',(item->>'active')::boolean AND NOT local_block,local_block,'nectargive',now(),item->>'page_url',item->>'give_url',item->>'coin_id',item->>'website',item->>'logo_url',CASE WHEN (item->>'active')::boolean AND NOT local_block THEN NULL ELSE now() END)
  ON CONFLICT(address) DO UPDATE SET name=excluded.name,slug=excluded.slug,category=excluded.category,active=excluded.active AND NOT egiving_recipients.blocked,blocked=egiving_recipients.blocked OR excluded.blocked,source=excluded.source,synced_at=excluded.synced_at,page_url=excluded.page_url,give_url=excluded.give_url,coin_id=excluded.coin_id,website=excluded.website,logo_url=excluded.logo_url,retired_at=CASE WHEN excluded.active AND NOT egiving_recipients.blocked THEN NULL ELSE coalesce(egiving_recipients.retired_at,now()) END;
 END LOOP;
 FOR prev IN SELECT * FROM public.egiving_recipients r WHERE r.kind='church' AND (r.active OR r.pending_address IS NOT NULL) AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(_snapshot->'institutions') x WHERE lower(x->>'slug')=lower(r.slug) AND (x->>'active')::boolean OR x->>'donation_address'=r.address AND (x->>'active')::boolean) LOOP
  UPDATE public.egiving_recipients SET active=false,retired_at=coalesce(retired_at,now()),pending_address=NULL,pending_payload=NULL,pending_activates_at=NULL,synced_at=now() WHERE address=prev.address;
  INSERT INTO public.security_events(kind,detail) VALUES('donation_feed_changed',jsonb_build_object('action','deactivated','old_address',prev.address,'slug',prev.slug,'baseline_total',active_total,'review_approved',_approved,'counted_removal',prev.active AND NOT prev.blocked));
 END LOOP;
 UPDATE public.hme_give_sync SET last_issued_at=issued,last_synced_at=now(),last_attempt_at=now(),last_error=NULL,recipient_count=(SELECT count(*) FROM public.egiving_recipients WHERE kind='church' AND active AND NOT blocked),backup=_snapshot WHERE id=1;
 RETURN jsonb_build_object('ok',true,'count',jsonb_array_length(_snapshot->'institutions'));
END $$;
REVOKE ALL ON FUNCTION public.apply_nectargive_snapshot(jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_nectargive_snapshot(jsonb,boolean) TO service_role;