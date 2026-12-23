import { HME_SITE } from "./hme-protocol";

export function hmeSiteCode() {
  return process.env["HME_SITE_CODE"]?.trim() || HME_SITE;
}
