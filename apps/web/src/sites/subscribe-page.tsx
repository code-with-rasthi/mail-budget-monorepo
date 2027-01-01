import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { currentReader } from "./reader-session";
import { requestedSite } from "./requested-site";
import { SubscribeScreen } from "./subscribe-screen";
import { STEP_PATHS, type SubscribeStep } from "./subscribe-steps";

type Params = Promise<{ host: string }>;

/** Our own pages on a published website: signing in, choosing a plan, and coming back from paying. */
export async function subscribePageMetadata(params: Params): Promise<Metadata> {
  const result = await requestedSite(decodeURIComponent((await params).host));
  return {
    title: result.ok ? result.site.publication.name : "Site not found",
    robots: { index: false },
  };
}

export async function SubscribePage({ params, step }: { params: Params; step: SubscribeStep }) {
  const result = await requestedSite(decodeURIComponent((await params).host));
  if (!result.ok) notFound();
  const { site } = result;
  if (site.redirectTo)
    permanentRedirect(`https://${site.redirectTo}${STEP_PATHS[step]}`);
  return <SubscribeScreen site={site} step={step} reader={await currentReader(site.publication.slug)} />;
}
