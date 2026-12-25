import { api } from "@/lib/api";
import type { PaidPlan, Payments, PlanInput } from "./paid-plans";

const base = (publicationId: string) => "/publications/" + encodeURIComponent(publicationId);
const plan = (publicationId: string, planId: string) =>
  base(publicationId) + "/paid-plans/" + encodeURIComponent(planId);

export const listPlans = (publicationId: string) =>
  api<{ items: PaidPlan[] }>(base(publicationId) + "/paid-plans").then(({ items }) => items);

/** Creates a plan when it has no id yet, or patches the sent fields on an existing plan. */
export function savePlan(publicationId: string, planId: string, input: Partial<PlanInput>): Promise<PaidPlan>;
export function savePlan(publicationId: string, planId: string | null, input: PlanInput): Promise<PaidPlan>;
export function savePlan(publicationId: string, planId: string | null, input: Partial<PlanInput>) {
  return planId
    ? api<PaidPlan>(plan(publicationId, planId), { method: "PATCH", body: input })
    : api<PaidPlan>(base(publicationId) + "/paid-plans", { method: "POST", body: input });
}

export const setPlanLive = (publicationId: string, planId: string, live: boolean) =>
  api<PaidPlan>(plan(publicationId, planId) + (live ? "/live" : "/draft"), { method: "POST" });

export const deletePlan = (publicationId: string, planId: string) =>
  api<void>(plan(publicationId, planId), { method: "DELETE" });

export const getPayments = (publicationId: string) =>
  api<Payments>(base(publicationId) + "/payments");

/** A single-use address of Stripe's own page. Stripe comes back to `planId`. */
export const connectStripe = (publicationId: string, body: { country?: string; planId?: string }) =>
  api<{ url: string }>(base(publicationId) + "/payments/connect", { method: "POST", body });
