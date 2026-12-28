/**
 * Whether a request that changes something was made by this website, not by another one.
 * SameSite cookies aren't enough: every <slug> site under our domain counts as the same site.
 */
export function fromThisSite(request: Pick<Request, "headers">) {
  const origin = request.headers.get("origin");
  try {
    return !!origin && new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}
