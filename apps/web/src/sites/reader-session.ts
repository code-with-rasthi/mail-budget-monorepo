import { cookies } from "next/headers";
import { API_URL } from "@/lib/api";

const API = (process.env.API_INTERNAL_URL ?? API_URL).replace(/\/$/, "");
const SECURE = process.env.NODE_ENV === "production";

/**
 * Who is signed in to a published website. The cookie belongs to the website's own host, a
 * free address or a writer's own domain alike, so no other site can read it. Browsers refuse
 * the __Host- name unless the cookie is Secure and tied to this one host.
 */
const COOKIE = SECURE ? "__Host-publinn_reader" : "publinn_reader";

export const readerToken = async () => (await cookies()).get(COOKIE)?.value;

export async function saveReaderToken(token: string, expires: Date) {
  (await cookies()).set(COOKIE, token, { httpOnly: true, secure: SECURE, sameSite: "lax", path: "/", expires });
}

export async function forgetReader() {
  (await cookies()).set(COOKIE, "", { httpOnly: true, secure: SECURE, sameSite: "lax", path: "/", maxAge: 0 });
}

/** Asks the API as this reader. Never cached: what they may read can change at any time. */
export function readerApi(
  slug: string,
  path: string,
  { method = "GET", token, body, visitor }: { method?: string; token?: string; body?: object; visitor?: string | null } = {},
) {
  return fetch(`${API}/v1/public/sites/${encodeURIComponent(slug)}/${path}`, {
    method,
    cache: "no-store",
    headers: {
      accept: "application/json",
      ...(body && { "Content-Type": "application/json" }),
      ...(token && { "X-Reader-Session": token }),
      // Set by Cloudflare on what we received, so the API can limit each visitor.
      ...(visitor && { "CF-Connecting-IP": visitor }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
}

export const answer = (status: number, body: object | null = null) =>
  new Response(body && JSON.stringify(body), {
    status,
    headers: { "Cache-Control": "private, no-store", ...(body && { "Content-Type": "application/json" }) },
  });
