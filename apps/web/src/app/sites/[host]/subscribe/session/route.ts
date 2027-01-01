import { answer, forgetReader, readerApi, readerToken, saveReaderToken } from "@/sites/reader-session";
import { fromThisSite } from "@/sites/from-this-site";
import { requestedSite } from "@/sites/requested-site";

type Context = { params: Promise<{ host: string }> };

const siteOf = async ({ params }: Context) => {
  const result = await requestedSite(decodeURIComponent((await params).host));
  return result.ok ? result.site : null;
};

/** Signs in: swaps the emailed token for a session, kept in a cookie scripts can't read. */
export async function POST(request: Request, context: Context) {
  if (!fromThisSite(request)) return answer(403, { code: "wrong_site" });
  const site = await siteOf(context);
  if (!site) return answer(404, { code: "site_not_found" });
  const input = (await request.json().catch(() => null)) as { token?: unknown } | null;
  if (typeof input?.token !== "string") return answer(400, { code: "sign_in_link_invalid" });
  const response = await readerApi(site.publication.slug, "session", {
    method: "POST",
    body: { token: input.token },
    visitor: request.headers.get("cf-connecting-ip"),
  });
  if (!response.ok)
    return answer(response.status, { code: response.status === 400 ? "sign_in_link_invalid" : "sign_in_failed" });
  const { token, expiresAt, returnTo } = (await response.json()) as { token: string; expiresAt: string; returnTo: string };
  await saveReaderToken(token, new Date(expiresAt));
  return answer(200, { returnTo });
}

/** Signs out, here and in the database. */
export async function DELETE(request: Request, context: Context) {
  if (!fromThisSite(request)) return answer(403, { code: "wrong_site" });
  const site = await siteOf(context);
  const token = await readerToken();
  if (site && token) {
    const response = await readerApi(site.publication.slug, "session", { method: "DELETE", token });
    if (!response.ok) return answer(502, { code: "sign_out_failed" });
  }
  await forgetReader();
  return answer(204);
}
