import { describe, expect, it } from "vitest";
import { geocodeQuery, pickGeocodeResult } from "./store-geocode";

const addr = { business_address: "4705 E Carefree Hwy", business_city: "Cave Creek", business_region: "AZ", business_postal_code: "85331", business_country: "United States" };

describe("store geocoding", () => {
  it("builds a full address query", () => {
    expect(geocodeQuery(addr)).toBe("4705 E Carefree Hwy, Cave Creek, AZ, 85331, United States");
  });
  it("never pins a store without a street", () => {
    expect(geocodeQuery({ ...addr, business_address: "  " })).toBeNull();
  });
  it("accepts a precise result", () => {
    expect(pickGeocodeResult({ status: "OK", results: [{ geometry: { location: { lat: 33.8, lng: -111.9 }, location_type: "ROOFTOP" } }] })).toEqual({ lat: 33.8, lng: -111.9 });
  });
  it("rejects approximate, failed or out-of-range results", () => {
    expect(pickGeocodeResult({ status: "OK", results: [{ geometry: { location: { lat: 33, lng: -111 }, location_type: "APPROXIMATE" } }] })).toBeNull();
    expect(pickGeocodeResult({ status: "ZERO_RESULTS", results: [] })).toBeNull();
    expect(pickGeocodeResult({ status: "OK", results: [{ geometry: { location: { lat: 200, lng: 0 } } }] })).toBeNull();
  });
});
