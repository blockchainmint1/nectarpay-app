ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS business_geocoded_at timestamptz;
ALTER TABLE public.stores ADD COLUMN IF NOT EXISTS business_geocode_tried_at timestamptz;

CREATE OR REPLACE FUNCTION public.clear_geocoded_pin_on_address_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF (NEW.business_address, NEW.business_city, NEW.business_region, NEW.business_postal_code, NEW.business_country)
     IS DISTINCT FROM (OLD.business_address, OLD.business_city, OLD.business_region, OLD.business_postal_code, OLD.business_country) THEN
    NEW.business_geocode_tried_at := NULL;
    IF OLD.business_geocoded_at IS NOT NULL
       AND NEW.business_lat IS NOT DISTINCT FROM OLD.business_lat
       AND NEW.business_lng IS NOT DISTINCT FROM OLD.business_lng THEN
      NEW.business_lat := NULL;
      NEW.business_lng := NULL;
      NEW.business_geocoded_at := NULL;
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS clear_geocoded_pin_on_address_change ON public.stores;
CREATE TRIGGER clear_geocoded_pin_on_address_change BEFORE UPDATE ON public.stores
FOR EACH ROW EXECUTE FUNCTION public.clear_geocoded_pin_on_address_change();