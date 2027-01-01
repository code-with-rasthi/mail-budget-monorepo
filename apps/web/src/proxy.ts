import { NextResponse, type NextRequest } from "next/server";
import { SITES_ROUTE, siteHostname } from "./lib/site-host";

const ROOT_DOMAIN = process.env.NEXT_PUBLIC_SITE_DOMAIN ?? "mailbudget.app";

/**
 * Serves each writer's public site from this app. A request for a site host
 * (jane.mailbudget.app, jane.localhost:3000, news.janesite.com) is rewritten
 * to /sites/<host>/<path>; the address bar keeps the reader's URL. Requests
 * for the app's own hosts pass through, except the internal /sites route.
 */
export function proxy(request: NextRequest) {
  const host = siteHostname(request.headers.get("host"), ROOT_DOMAIN);
  const { pathname, search } = request.nextUrl;
  if (!host) {
    if (pathname === SITES_ROUTE || pathname.startsWith(SITES_ROUTE + "/"))
      return new NextResponse(null, { status: 404 });
    return NextResponse.next();
  }
  const url = request.nextUrl.clone();
  url.pathname = `${SITES_ROUTE}/${encodeURIComponent(host)}${pathname === "/" ? "" : pathname}`;
  url.search = search;
  return NextResponse.rewrite(url);
}

export const config = {
  // Skip Next.js assets and files with an extension (images, icons, robots.txt):
  // sites use the same bundled assets as the app. Never skip /sites: the host in it has dots.
  matcher: ["/((?!_next/|.*\\.[^/]+$).*)", "/sites/:path*"],
};
