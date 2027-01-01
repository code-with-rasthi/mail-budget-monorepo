import { headers } from "next/headers";
import { SITE_DOMAIN } from "../lib/publication";
import { siteHostname } from "../lib/site-host";
import { getSite, type SiteResult } from "./site-api";

/**
 * The published site at /sites/<host>, only for a request made to that host. proxy.ts keeps
 * the reader's Host header when it rewrites, so a direct visit to /sites/<host> on the
 * dashboard or on another site has a different one, and no other header can change that.
 */
export async function requestedSite(host: string): Promise<SiteResult> {
  if (siteHostname((await headers()).get("host"), SITE_DOMAIN) !== host)
    return { ok: false, code: "site_not_found" };
  return getSite(host);
}
