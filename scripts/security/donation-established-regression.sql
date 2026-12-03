-- Rollback-only regression: additions BEFORE the first removal cannot buy a budget.
-- Takes the same feed lock as production; no real recipient or alert persists.
BEGIN;
SELECT id FROM public.hme_give_sync WHERE id=1 FOR UPDATE;
DO $$
DECLARE payload jsonb; result jsonb; stats jsonb;
BEGIN
 UPDATE public.egiving_recipients SET active=false,pending_address=NULL,pending_payload=NULL,pending_activates_at=NULL WHERE kind='church';
 UPDATE public.security_events SET created_at=now()-interval '25 hours' WHERE kind='donation_feed_changed';
 UPDATE public.hme_give_sync SET last_issued_at=now()-interval '1 minute' WHERE id=1;
 INSERT INTO public.egiving_recipients(address,kind,name,slug,category,active,source,created_at)
 SELECT 'TEstablishedFixture'||n,'church','Established fixture '||n,'established-fixture-'||n,'other',true,'nectargive',now()-interval '25 hours' FROM generate_series(1,11) n;
 SELECT jsonb_build_object('sent_at',now()-interval '30 seconds','institutions',jsonb_agg(jsonb_build_object('slug',slug,'name',name,'category','other','active',true,'donation_address',address))) INTO payload FROM public.egiving_recipients WHERE active AND kind='church';
 payload:=jsonb_set(payload,'{institutions}',(payload->'institutions')||(SELECT jsonb_agg(jsonb_build_object('slug','established-new-'||n,'name','New fixture '||n,'category','other','active',true,'donation_address','TEstablishedNew'||n)) FROM generate_series(1,20) n));
 result:=public.apply_nectargive_snapshot(payload,false);
 IF result->>'ok'<>'true' OR coalesce((result->>'pending_review')::boolean,false) OR (SELECT count(*) FROM public.egiving_recipients WHERE active AND kind='church')<>31 THEN RAISE EXCEPTION 'Twenty additions must activate instantly'; END IF;
 IF (SELECT count(*) FROM public.security_events WHERE kind='donation_feed_changed' AND detail->>'action'='added' AND detail->>'new_address' LIKE 'TEstablishedNew%')<>20 THEN RAISE EXCEPTION 'Each new recipient must queue one alert'; END IF;
 -- The auditor's mirror image: 20 additions, THEN 6 of the original 11 removed.
 SELECT jsonb_build_object('sent_at',now()-interval '29 seconds','institutions',jsonb_agg(jsonb_build_object('slug',slug,'name',name,'category','other','active',true,'donation_address',address))) INTO payload FROM public.egiving_recipients WHERE active AND kind='church' AND address NOT IN ('TEstablishedFixture1','TEstablishedFixture2','TEstablishedFixture3','TEstablishedFixture4','TEstablishedFixture5','TEstablishedFixture6');
 stats:=public.donation_removal_stats(payload);
 IF (stats->>'current_removed_count')::int<>6 OR (stats->>'baseline_total')::int<>11 OR NOT (stats->>'requires_review')::boolean THEN RAISE EXCEPTION 'Adding 20 before removing 6 of 11 must require review: %',stats; END IF;
 result:=public.apply_nectargive_snapshot(payload,false);
 IF result->>'pending_review'<>'true' OR (SELECT count(*) FROM public.egiving_recipients WHERE active AND kind='church')<>31 THEN RAISE EXCEPTION 'Pending removal snapshot must apply nothing'; END IF;
 -- The complete replacement attack also must be held.
 SELECT jsonb_build_object('institutions',jsonb_agg(jsonb_build_object('slug',slug,'active',true,'donation_address',address))) INTO payload FROM public.egiving_recipients WHERE active AND address LIKE 'TEstablishedNew%';
 stats:=public.donation_removal_stats(payload);
 IF (stats->>'current_removed_count')::int<>11 OR (stats->>'baseline_total')::int<>11 OR NOT (stats->>'requires_review')::boolean THEN RAISE EXCEPTION 'Replacing all 11 originals must require review: %',stats; END IF;
 -- Both sides exclude recent additions: removing only those 20 is not 20/11.
 SELECT jsonb_build_object('institutions',jsonb_agg(jsonb_build_object('slug',slug,'active',true,'donation_address',address))) INTO payload FROM public.egiving_recipients WHERE active AND address LIKE 'TEstablishedFixture%';
 stats:=public.donation_removal_stats(payload);
 IF (stats->>'current_removed_count')::int<>0 OR (stats->>'baseline_total')::int<>11 OR (stats->>'requires_review')::boolean THEN RAISE EXCEPTION 'Recent additions must be excluded from both sides: %',stats; END IF;
 -- Recent additions removed in an earlier snapshot must not inflate rolling counts.
 INSERT INTO public.security_events(kind,detail) VALUES('donation_feed_changed',jsonb_build_object('action','deactivated','slug','established-new-1','old_address','TEstablishedNew1','baseline_total',31,'counted_removal',true,'review_approved',false));
 stats:=public.donation_removal_stats(payload);
 IF (stats->>'rolling_removed_count')::int<>0 OR (stats->>'baseline_total')::int<>11 THEN RAISE EXCEPTION 'A newly added removal must not enter rolling history: %',stats; END IF;
 -- A legacy row without an added event uses its creation date.
 INSERT INTO public.egiving_recipients(address,kind,name,slug,category,active,source) VALUES('TEstablishedLegacyNew','church','Recent legacy fixture','established-legacy-new','other',true,'nectargive');
 stats:=public.donation_removal_stats(payload);
 IF (stats->>'current_removed_count')::int<>0 OR (stats->>'baseline_total')::int<>11 THEN RAISE EXCEPTION 'Recent legacy row must not dilute the baseline: %',stats; END IF;
 -- A rotated destination is still the same established organization, not a new one.
 UPDATE public.egiving_recipients SET active=false WHERE address='TEstablishedFixture11';
 INSERT INTO public.egiving_recipients(address,kind,name,slug,category,active,source) VALUES('TEstablishedReplacement','church','Replacement fixture','established-fixture-11','other',true,'nectargive');
 stats:=public.donation_removal_stats(payload);
 IF (stats->>'baseline_total')::int<>11 THEN RAISE EXCEPTION 'Address replacement must retain established identity: %',stats; END IF;
END $$;
ROLLBACK;