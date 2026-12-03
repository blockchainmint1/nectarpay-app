-- Rollback-only checks against the real atomic feed functions. No alerts are sent.
BEGIN;
SELECT id FROM public.hme_give_sync WHERE id=1 FOR UPDATE;
DO $$
DECLARE payload jsonb; result jsonb; stats jsonb; rid uuid; old_rid uuid; admin_id uuid;
BEGIN
 -- Isolate fixtures without persisting any change to real recipients or events.
 UPDATE public.egiving_recipients SET active=false,pending_address=NULL,pending_payload=NULL,pending_activates_at=NULL WHERE kind='church';
 UPDATE public.security_events SET created_at=now()-interval '25 hours' WHERE kind='donation_feed_changed';
 UPDATE public.hme_give_sync SET last_issued_at=now()-interval '1 minute' WHERE id=1;
 INSERT INTO public.egiving_recipients(address,kind,name,slug,category,active,source,created_at)
 SELECT 'TRollingFixture'||n,'church','Rolling fixture '||n,'rolling-fixture-'||n,'other',true,'nectargive',now()-interval '25 hours' FROM generate_series(1,10) n;
 SELECT jsonb_build_object('sent_at',now()-interval '30 seconds','institutions',jsonb_agg(jsonb_build_object('slug',slug,'name',name,'category','other','active',true,'donation_address',address))) INTO payload FROM public.egiving_recipients WHERE active AND kind='church';
 payload:=jsonb_set(payload,'{institutions}',(payload->'institutions')||jsonb_build_array(jsonb_build_object('slug','rolling-new','name','New fixture','category','other','active',true,'donation_address','TRollingNew')));
 result:=public.apply_nectargive_snapshot(payload,false);
 IF result->>'ok'<>'true' OR NOT EXISTS(SELECT 1 FROM public.egiving_recipients WHERE address='TRollingNew' AND active AND pending_address IS NULL) THEN RAISE EXCEPTION 'New recipient must activate immediately'; END IF;
 IF (SELECT count(*) FROM public.security_events WHERE kind='donation_feed_changed' AND detail->>'action'='added' AND detail->>'new_address'='TRollingNew' AND notified_at IS NULL)<>1 THEN RAISE EXCEPTION 'Exactly one durable new-recipient alert required'; END IF;
 payload:=jsonb_set(payload,'{sent_at}',to_jsonb(now()-interval '29 seconds'));
 PERFORM public.apply_nectargive_snapshot(payload,false);
 IF (SELECT count(*) FROM public.security_events WHERE kind='donation_feed_changed' AND detail->>'action'='added' AND detail->>'new_address'='TRollingNew')<>1 THEN RAISE EXCEPTION 'Unchanged recipient must not repeat its added alert'; END IF;
 -- Advance the new fixture's authoritative birth beyond the 24-hour window
 -- before exercising the established 11-recipient removal budget.
 UPDATE public.security_events SET created_at=now()-interval '25 hours' WHERE kind='donation_feed_changed' AND detail->>'action'='added' AND detail->>'new_address'='TRollingNew';
 SELECT jsonb_build_object('sent_at',now()-interval '28 seconds','institutions',jsonb_agg(jsonb_build_object('slug',slug,'name',name,'category','other','active',true,'donation_address',address))) INTO payload FROM public.egiving_recipients WHERE active AND kind='church' AND address NOT IN ('TRollingFixture1','TRollingFixture2','TRollingFixture3');
 result:=public.apply_nectargive_snapshot(payload,false);
 IF coalesce((result->>'pending_review')::boolean,false) OR (SELECT count(*) FROM public.egiving_recipients WHERE active AND kind='church')<>8 THEN RAISE EXCEPTION 'First 3 of 11 removals should apply'; END IF;
 -- Add twenty recipients after the first removal: the denominator must stay 11.
 payload:=jsonb_set(payload,'{sent_at}',to_jsonb(now()-interval '27 seconds'));
 payload:=jsonb_set(payload,'{institutions}',(payload->'institutions')||(SELECT jsonb_agg(jsonb_build_object('slug','rolling-added-'||n,'name','Added fixture '||n,'category','other','active',true,'donation_address','TRollingAdded'||n)) FROM generate_series(1,20) n));
 result:=public.apply_nectargive_snapshot(payload,false);
 IF coalesce((result->>'pending_review')::boolean,false) THEN RAISE EXCEPTION 'Additions-only update must stay instant'; END IF;
 SELECT jsonb_build_object('sent_at',now()-interval '26 seconds','institutions',jsonb_agg(jsonb_build_object('slug',slug,'name',name,'category','other','active',true,'donation_address',address))) INTO payload FROM public.egiving_recipients WHERE active AND kind='church' AND address NOT IN ('TRollingFixture4','TRollingFixture5','TRollingFixture6');
 stats:=public.donation_removal_stats(payload);
 IF (stats->>'current_removed_count')::int<>3 OR (stats->>'rolling_removed_count')::int<>6 OR (stats->>'baseline_total')::int<>11 OR NOT (stats->>'requires_review')::boolean THEN RAISE EXCEPTION '6 of 11 cumulative removals must require review despite additions: %',stats; END IF;
 result:=public.apply_nectargive_snapshot(payload,false);
 IF result->>'pending_review'<>'true' OR (SELECT count(*) FROM public.egiving_recipients WHERE active AND kind='church')<>28 THEN RAISE EXCEPTION 'Rolling review must leave current recipients untouched'; END IF;
 rid:=(result->>'review_id')::uuid; old_rid:=rid;
 result:=public.apply_nectargive_snapshot(payload,false);
 IF result->>'status'<>'409' THEN RAISE EXCEPTION 'Replay must still be rejected'; END IF;
 payload:=jsonb_set(payload,'{sent_at}',to_jsonb(now()-interval '25 seconds'));
 result:=public.apply_nectargive_snapshot(payload,false); rid:=(result->>'review_id')::uuid;
 IF result->>'pending_review'<>'true' OR (SELECT status FROM public.egiving_sync_reviews WHERE id=old_rid)<>'superseded' THEN RAISE EXCEPTION 'Newer snapshot must not bypass rolling review'; END IF;
 SELECT user_id INTO admin_id FROM public.user_roles WHERE role='admin' LIMIT 1;
 PERFORM public.review_donation_snapshot(rid,false,admin_id);
 IF (SELECT count(*) FROM public.egiving_recipients WHERE active AND kind='church')<>28 THEN RAISE EXCEPTION 'Rejection must preserve recipients'; END IF;
 payload:=jsonb_set(payload,'{sent_at}',to_jsonb(now()-interval '24 seconds'));
 result:=public.apply_nectargive_snapshot(payload,false); rid:=(result->>'review_id')::uuid;
 IF result->>'pending_review'<>'true' THEN RAISE EXCEPTION 'Rejected review must not clear removal history'; END IF;
 PERFORM public.review_donation_snapshot(rid,true,admin_id);
 IF (SELECT count(*) FROM public.egiving_recipients WHERE active AND kind='church')<>25 THEN RAISE EXCEPTION 'Admin approval must apply the three held removals'; END IF;
 stats:=public.donation_removal_stats(payload);
 IF (stats->>'rolling_removed_count')::int<>3 OR (stats->>'requires_review')::boolean THEN RAISE EXCEPTION 'Approved removals must not count or block an unchanged update: %',stats; END IF;
 -- Exact half is allowed; the next incremental removal crosses the threshold.
 UPDATE public.security_events SET created_at=now()-interval '25 hours' WHERE kind='donation_feed_changed';
 UPDATE public.egiving_recipients SET active=(address LIKE 'TRollingFixture%'),blocked=false WHERE kind='church';
 SELECT jsonb_build_object('sent_at',now()-interval '23 seconds','institutions',jsonb_agg(jsonb_build_object('slug',slug,'name',name,'category','other','active',true,'donation_address',address))) INTO payload FROM public.egiving_recipients WHERE active AND address IN ('TRollingFixture6','TRollingFixture7','TRollingFixture8','TRollingFixture9','TRollingFixture10');
 result:=public.apply_nectargive_snapshot(payload,false);
 IF coalesce((result->>'pending_review')::boolean,false) OR (SELECT count(*) FROM public.egiving_recipients WHERE active AND kind='church')<>5 THEN RAISE EXCEPTION 'Exactly 5 of 10 removals should apply'; END IF;
 SELECT jsonb_build_object('sent_at',now()-interval '22 seconds','institutions',jsonb_agg(jsonb_build_object('slug',slug,'name',name,'category','other','active',true,'donation_address',address))) INTO payload FROM public.egiving_recipients WHERE active AND kind='church' AND address<>'TRollingFixture6';
 stats:=public.donation_removal_stats(payload);
 IF (stats->>'rolling_removed_count')::int<>6 OR NOT (stats->>'requires_review')::boolean THEN RAISE EXCEPTION 'Sixth removal must cross the rolling threshold'; END IF;
 -- Duplicate/case-variant events cannot spend the budget twice.
 INSERT INTO public.security_events(kind,detail) VALUES('donation_feed_changed',jsonb_build_object('action','deactivated','slug','ROLLING-FIXTURE-1','old_address','TRollingFixture1','baseline_total',10,'review_approved',false));
 stats:=public.donation_removal_stats(payload);
 IF (stats->>'rolling_removed_count')::int<>6 THEN RAISE EXCEPTION 'Duplicate removal events counted more than once'; END IF;
 -- Exactly 24h is outside the preceding window, not a permanent accumulated budget.
 UPDATE public.security_events SET created_at=now()-interval '24 hours' WHERE kind='donation_feed_changed';
 stats:=public.donation_removal_stats(payload);
 IF (stats->>'rolling_removed_count')::int<>1 OR (stats->>'baseline_total')::int<>5 OR (stats->>'requires_review')::boolean THEN RAISE EXCEPTION 'Removal budget did not expire at 24 hours: %',stats; END IF;
 INSERT INTO public.security_events(kind,detail) VALUES('donation_feed_changed',jsonb_build_object('action','deactivated','slug','inactive-hold','old_address','THold','baseline_total',5,'counted_removal',false));
 stats:=public.donation_removal_stats(payload);
 IF (stats->>'rolling_removed_count')::int<>1 THEN RAISE EXCEPTION 'Inactive hold cancellation must not count as a removal'; END IF;
 IF has_function_privilege('anon','public.donation_removal_stats(jsonb)','EXECUTE') OR has_function_privilege('authenticated','public.donation_removal_stats(jsonb)','EXECUTE') OR NOT has_function_privilege('service_role','public.donation_removal_stats(jsonb)','EXECUTE') THEN RAISE EXCEPTION 'Removal helper must remain service-only'; END IF;
END $$;
ROLLBACK;