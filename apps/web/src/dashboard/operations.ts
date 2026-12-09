import type { Subscriber } from "./model";
export interface ImportInput {
  name: string;
  email: string;
}
export interface ImportRow extends ImportInput {
  result: "Ready" | "Duplicate" | "Invalid";
  reason: string;
}
export function validEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
export function previewSubscriberImport(
  input: ImportInput[],
  existing: Pick<Subscriber, "email">[],
): ImportRow[] {
  const seen = new Set(existing.map((s) => s.email.trim().toLowerCase()));
  return input.map((row) => {
    const name = row.name.trim();
    const email = row.email.trim().toLowerCase();
    if (!name || !validEmail(email))
      return {
        name,
        email,
        result: "Invalid",
        reason: !name ? "Name is required" : "Invalid email address",
      };
    if (seen.has(email))
      return { name, email, result: "Duplicate", reason: "Email already exists" };
    seen.add(email);
    return { name, email, result: "Ready", reason: "Ready to import" };
  });
}
export const sampleImport: ImportInput[] = [
  { name: "Jamie Lee", email: "jamie.lee@example.com" },
  { name: "Maya Patel", email: "maya.patel@example.com" },
  { name: "Eli Brooks", email: "eli.brooks@example.com" },
  { name: "Olivia Rhye", email: "olivia.rhye@example.com" },
  { name: "Missing address", email: "not-an-email" },
];
