import { fromThisSite } from "./from-this-site";
import { answer, readerApi, readerToken } from "./reader-session";
import { requestedSite } from "./requested-site";

/** Changes the signed-in reader's own plan. The API checks that it is theirs. */
export const planAction = (action: "cancel" | "card" | "card/saved") =>
  async function POST(request: Request, { params }: { params: Promise<{ host: string }> }) {
    if (!fromThisSite(request)) return answer(403, { code: "wrong_site" });
    const token = await readerToken();
    if (!token) return answer(401, { code: "reader_signed_out" });
    const result = await requestedSite(decodeURIComponent((await params).host));
    if (!result.ok) return answer(404, { code: "site_not_found" });
    const input = (await request.json().catch(() => null)) as { planId?: unknown } | null;
    if (typeof input?.planId !== "string") return answer(400, { code: "plan_not_found" });
    const response = await readerApi(result.site.publication.slug, `session/plan/${action}`, {
      method: "POST",
      token,
      body: { planId: input.planId },
      visitor: request.headers.get("cf-connecting-ip"),
    });
    if (response.status === 204) return answer(204);
    const body = (await response.json().catch(() => null)) as { url?: string; code?: string; message?: string } | null;
    if (response.ok) return answer(200, { url: body?.url });
    return answer(response.status, { code: body?.code ?? "plan_change_failed", message: body?.message });
  };
