export type EmailFooterPublication = {
  name: string;
  logoUrl?: string | null;
  mailingAddress?: string | null;
};

export const EMAIL_FOOTER_BRAND = "Email Budget";
export const FOOTER_LOGO_SIZE = { default: 120, min: 24, max: 240 } as const;

export function emailFooterLogoWidth(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(FOOTER_LOGO_SIZE.max, Math.max(FOOTER_LOGO_SIZE.min, value))
    : FOOTER_LOGO_SIZE.default;
}

const placeholderCopy = [
  "Your publication · Your address",
  "The Budgetly Letter\nYour publication address",
];

export function emailFooterContent(publication: EmailFooterPublication | undefined, copy: string) {
  return {
    name: publication?.name.trim() ?? "",
    logoUrl: publication?.logoUrl,
    address: publication?.mailingAddress?.trim() ?? "",
    // Keep authored notes while replacing the default sample identity and address.
    copy: !copy.trim() || (publication && placeholderCopy.includes(copy.trim())) ? "" : copy,
  };
}
