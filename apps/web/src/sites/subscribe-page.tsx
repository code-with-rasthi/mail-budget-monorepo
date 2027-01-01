import type { Data } from "@puckeditor/core";
import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import type { WebsiteRoot } from "@/puck/website/model";
import { setPageSitePartVisibility } from "@/puck/website/page-site-parts";
import { currentReader } from "./reader-session";
import { getSite } from "./site-api";
import { SubscribeScreen } from "./subscribe-screen";
import { siteForPage } from "./site-for-page";
import { siteLook } from "./site-look";
import { STEP_PATHS, type SubscribeStep } from "./subscribe-steps";

const { content } = setPageSitePartVisibility(
  { root: { props: {} }, content: [] }, "header", true, () => "subscribe",
);
const HEADER = { root: { props: { partOnly: true } }, content } as Data;

type Params = Promise<{ host: string }>;

/** Our own pages on a published website: signing in, choosing a plan, and coming back from paying. */
export async function subscribePageMetadata(params: Params): Promise<Metadata> {
  const result = await getSite(decodeURIComponent((await params).host));
  return {
    title: result.ok ? result.site.publication.name : "Site not found",
    robots: { index: false },
  };
}

export async function SubscribePage({ params, step }: { params: Params; step: SubscribeStep }) {
  const result = await getSite(decodeURIComponent((await params).host));
  if (!result.ok) notFound();
  const { site } = result;
  if (site.redirectTo)
    permanentRedirect(`https://${site.redirectTo}${STEP_PATHS[step]}`);
  const { pages, parts } = site.website;
  const home = pages.find(({ path }) => path === "/")?.data.root.props as Partial<WebsiteRoot> | undefined;
  const frame = { contentWidth: home?.contentWidth, gutter: home?.gutter, customCss: home?.customCss };
  return (
    <SubscribeScreen
      site={siteForPage(site, HEADER, STEP_PATHS[step])} header={HEADER}
      look={siteLook({ header: parts.header, pages })} frame={frame}
      step={step} reader={await currentReader(site.publication.slug)}
    />
  );
}
