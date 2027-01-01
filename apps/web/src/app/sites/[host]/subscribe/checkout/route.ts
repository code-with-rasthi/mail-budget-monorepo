import { fromThisSite } from "@/sites/from-this-site";
import { answer, readerApi, readerToken } from "@/sites/reader-session";
import { requestedSite } from "@/sites/requested-site";

/** Lets the signed-in reader of this website use the plan screen. 401 when nobody is signed in. */
export async function POST(request: Request, { params }: { params: Promise<{ host: string }> }) {
  if (!fromThisSite(request)) return answer(403, { code: "wrong_site" });
  const token = await readerToken();
  if (!token) return answer(401, { code: "reader_signed_out" });
  const result = await requestedSite(decodeURIComponent((await params).host));
  if (!result.ok) return answer(404, { code: "site_not_found" });
  const response = await readerApi(result.site.publication.slug, "session/checkout", { method: "POST", token });
  if (!response.ok)
    return response.status === 401
      ? answer(401, { code: "reader_signed_out" })
      : answer(502, { code: "checkout_failed" });
  return answer(200, (await response.json()) as object);
}
