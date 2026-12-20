import { api } from "./api";

/** A DNS record the writer adds where their domain is managed. */
export interface DnsRecord {
  type: "CNAME" | "TXT";
  name: string;
  value: string;
  /** routing: required. ownership: optional, helps when the CNAME alone isn't enough. */
  purpose: "routing" | "ownership";
}

export interface ApiDomain {
  id: string;
  hostname: string;
  url: string;
  status: "PENDING" | "VERIFIED" | "FAILED";
  dnsRecords: DnsRecord[];
  lastError: string | null;
  verifiedAt: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
}

export interface DomainList {
  /** The hostname every CNAME points at, e.g. sites.moneyvaa.com. */
  target: string;
  /** Development without Cloudflare: verification is simulated. */
  simulated: boolean;
  /** False when the server has no hosting configured. */
  available: boolean;
  domains: ApiDomain[];
}

const base = (publicationId: string) => "/publications/" + publicationId + "/domains";

export const listDomains = (publicationId: string) => api<DomainList>(base(publicationId));

export const addDomain = (publicationId: string, hostname: string) =>
  api<ApiDomain>(base(publicationId), { method: "POST", body: { hostname } });

export const checkDomain = (publicationId: string, domainId: string) =>
  api<ApiDomain>(base(publicationId) + "/" + domainId + "/check", { method: "POST" });

export const removeDomain = (publicationId: string, domainId: string) =>
  api<void>(base(publicationId) + "/" + domainId, { method: "DELETE" });
