/** Stripe counts in a currency's smallest unit: cents, or whole yen. */
export function money(cents: number, currency = "USD") {
  const style = { style: "currency", currency } as const;
  const digits = new Intl.NumberFormat("en-US", style).resolvedOptions().maximumFractionDigits ?? 2;
  const unit = 10 ** digits;
  return new Intl.NumberFormat("en-US", { ...style, minimumFractionDigits: cents % unit ? digits : 0 }).format(cents / unit);
}
