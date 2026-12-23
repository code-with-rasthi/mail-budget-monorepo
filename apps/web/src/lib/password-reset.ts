/** Reads the secret from a reset link, /reset-password#token=… Empty if the link is broken. */
export function resetTokenFromHash(hash: string): string {
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("token") ?? "";
  return /^[A-Za-z0-9_-]{20,200}$/.test(token) ? token : "";
}
