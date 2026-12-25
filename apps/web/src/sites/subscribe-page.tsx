import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { DONE_PATH, PLAN_PATH } from "@/lib/reader-checkout";
import { getSite } from "./site-api";
import { SubscribeScreen } from "./subscribe-screen";

type Params = Promise<{ host: string }>;

/** Our own pages on a published website: choosing a plan, and coming back from paying. */
export async function subscribePageMetadata(params: Params): Promise<Metadata> {
  const result = await getSite(decodeURIComponent((await params).host));
  return {
    title: result.ok ? result.site.publication.name : "Site not found",
    robots: { index: false },
  };
}

export async function SubscribePage({ params, step }: { params: Params; step: "plan" | "done" }) {
  const result = await getSite(decodeURIComponent((await params).host));
  if (!result.ok) notFound();
  const { site } = result;
  if (site.redirectTo)
    permanentRedirect(`https://${site.redirectTo}${step === "plan" ? PLAN_PATH : DONE_PATH}`);
  return <SubscribeScreen site={site} step={step} />;
}
