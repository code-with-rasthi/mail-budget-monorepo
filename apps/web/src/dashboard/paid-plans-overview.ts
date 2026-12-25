import { initials } from "./model.ts";

export type PaymentStatus = "PAID" | "PARTLY_REFUNDED" | "REFUNDED" | "TRYING_AGAIN" | "FAILED";
export type PaymentBillingPeriod = "MONTHLY" | "YEARLY";
export type PaymentBadgeTone = "green" | "blue" | "gray" | "yellow" | "red";

export interface PaidPlansOverviewData {
  paidReaders: { now: number; changeThisMonth: number }; totalReaders: number;
  monthlyEarnings: { cents: number; changeCents: number; currency: string };
  stoppedThisMonth: { readers: number; percent: number | null };
  months: { month: string; paidReaders: number }[];
  failedCards: { readers: number; nextAttemptAt: string | null };
}
export interface PaymentHistoryItem {
  id: string; planName: string; billingPeriod: PaymentBillingPeriod;
  reader: { id: string; name: string | null; email: string } | null;
  amountCents: number; refundedCents: number; currency: string; date: string; status: PaymentStatus;
}
export interface PaymentHistoryPage { items: PaymentHistoryItem[]; next: string | null }
export interface PaymentPayoutData {
  payout: { amount: number; currency: string; arrivesAt: string } | null;
  balance: { currency: string; amount: number }[];
}
export type PayoutNotice = { kind: "payout"; title: string; detail: string }
  | { kind: "balance"; lines: string[]; detail: string } | { kind: "none" };

const wholeNumber = new Intl.NumberFormat("en-US");
const utc = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" });
const [utcMonthShort, utcMonthCompact, utcMonthFull, utcDayFormat] = [
  utc({ month: "short" }), utc({ month: "short", year: "numeric" }),
  utc({ month: "long", year: "numeric" }), utc({ month: "short", day: "numeric" }),
];

/** Formats an amount in the currency's smallest unit (e.g. cents for USD, yen for JPY). */
export function formatCurrency(smallestUnit: number, currency: string, fixed = false): string {
  const code = currency.trim().toUpperCase() || "USD";
  try {
    const digits = new Intl.NumberFormat("en-US", { style: "currency", currency: code }).resolvedOptions().maximumFractionDigits ?? 2;
    const divisor = 10 ** digits;
    const min = fixed || smallestUnit % divisor !== 0 ? digits : 0;
    return new Intl.NumberFormat("en-US", {
      style: "currency", currency: code, minimumFractionDigits: min, maximumFractionDigits: digits,
    }).format(smallestUnit / divisor);
  } catch {
    const min = fixed || smallestUnit % 100 !== 0 ? 2 : 0;
    return `${code} ${(smallestUnit / 100).toLocaleString("en-US", { minimumFractionDigits: min, maximumFractionDigits: 2 })}`;
  }
}

export const formatSignedCurrency = (smallestUnit: number, currency: string) =>
  smallestUnit === 0 ? null : `${smallestUnit > 0 ? "+" : "-"}${formatCurrency(Math.abs(smallestUnit), currency)}`;
export const formatReaderChange = (change: number) =>
  change === 0 ? null : `${change > 0 ? "+" : "-"}${wholeNumber.format(Math.abs(change))} this month`;
export function formatReaderShare(paidReaders: number, totalReaders: number): string | null {
  if (totalReaders <= 0 || paidReaders < 0 || paidReaders > totalReaders) return null;
  return `${Math.round((paidReaders * 100) / totalReaders)}% of your ${wholeNumber.format(totalReaders)} ${totalReaders === 1 ? "reader" : "readers"}`;
}
export const formatStoppedPercent = (percent: number | null) =>
  percent === null || percent <= 0 ? null : `${percent.toLocaleString("en-US", { maximumFractionDigits: 1 })}% of your paid readers`;
export const formatReaderCount = (count: number) =>
  `${wholeNumber.format(count)} ${count === 1 ? "paid reader" : "paid readers"}`;
/** Formats a `YYYY-MM` key in UTC so local timezones never shift the month. */
export function formatMonthBar(month: string) {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  const date = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 15)) : null;
  if (!date || !Number.isFinite(date.getTime())) return { short: month, compact: month, full: month };
  return { short: utcMonthShort.format(date), compact: utcMonthCompact.format(date), full: utcMonthFull.format(date) };
}
export function formatUtcDay(iso: string): string | null {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? utcDayFormat.format(date) : null;
}
export function formatPaymentDate(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
  }).format(date);
}

export function formatFailedCards(failedCards: PaidPlansOverviewData["failedCards"], now = new Date()) {
  if (failedCards.readers <= 0) return null;
  const retryDay = failedCards.nextAttemptAt ? formatPaymentDate(failedCards.nextAttemptAt, now) : "";
  return {
    title: `${wholeNumber.format(failedCards.readers)} ${failedCards.readers === 1 ? "card" : "cards"} did not go through`,
    detail: retryDay ? `Stripe will try again on ${retryDay}.` : "Stripe is trying again.",
  };
}

export function payoutNotice(data: PaymentPayoutData): PayoutNotice {
  if (data.payout && data.payout.amount > 0) {
    const day = formatUtcDay(data.payout.arrivesAt);
    return {
      kind: "payout",
      title: `${formatCurrency(data.payout.amount, data.payout.currency)} is on its way`,
      detail: `${day ? `Expected at your bank on ${day}. ` : ""}Includes everything in your Stripe account.`,
    };
  }
  const totals = new Map<string, number>();
  for (const { currency, amount } of data.balance) {
    const code = currency.trim().toUpperCase();
    if (code) totals.set(code, (totals.get(code) ?? 0) + amount);
  }
  const lines = [...totals].filter(([, amount]) => amount > 0)
    .map(([currency, amount]) => `${formatCurrency(amount, currency)} is waiting in Stripe`);
  return lines.length
    ? { kind: "balance", lines, detail: "It hasn’t been sent to your bank yet. Includes everything in your Stripe account." }
    : { kind: "none" };
}

const statusMeta: Record<PaymentStatus, { label: string; tone: PaymentBadgeTone }> = {
  PAID: { label: "Paid", tone: "green" }, PARTLY_REFUNDED: { label: "Partly refunded", tone: "blue" },
  REFUNDED: { label: "Refunded", tone: "gray" }, TRYING_AGAIN: { label: "Trying again", tone: "yellow" },
  FAILED: { label: "Failed", tone: "red" },
};
export const paymentStatusMeta = (status: PaymentStatus) => statusMeta[status];
export const billingPeriodLabel = (period: PaymentBillingPeriod) => (period === "YEARLY" ? "Yearly" : "Monthly");

export function paymentReaderDisplay(reader: PaymentHistoryItem["reader"]) {
  if (!reader) return { primary: "Deleted reader", secondary: null as string | null, initials: null as string | null };
  const name = reader.name?.trim() ?? "";
  const fallback = reader.email.trim().slice(0, 2).toUpperCase() || "?";
  return name
    ? { primary: name, secondary: reader.email, initials: initials(name) || fallback }
    : { primary: reader.email, secondary: null, initials: fallback };
}

export const hasOverviewPayments = (overview: PaidPlansOverviewData) =>
  overview.paidReaders.now > 0 || overview.months.some((entry) => entry.paidReaders > 0);
export const hasNoPaymentsEver = (overview: PaidPlansOverviewData, history: PaymentHistoryPage) =>
  history.items.length === 0 && !hasOverviewPayments(overview);

export function showEmptyPayoutNotice(
  isOwner: boolean,
  payout: { state: "loading" } | { state: "error" } | { state: "ready"; data: PaymentPayoutData },
  retrying: boolean,
) {
  if (!isOwner) return false;
  if (payout.state === "loading") return retrying;
  return payout.state === "error" || payoutNotice(payout.data).kind !== "none";
}

export function mergePaymentItems(existing: readonly PaymentHistoryItem[], incoming: readonly PaymentHistoryItem[]) {
  const seen = new Set(existing.map((item) => item.id));
  return [...existing, ...incoming.filter((item) => !seen.has(item.id) && (seen.add(item.id), true))];
}
