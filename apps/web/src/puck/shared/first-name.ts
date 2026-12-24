export const FIRST_NAME_TAG = "budgetly-first-name";
export const FIRST_NAME_FALLBACK = "there";
export const FIRST_NAME_LIMIT = 80;
export const FIRST_NAME_SAMPLE = "Sara";
/** Rendering with this as the name leaves the field for the API to fill in for each subscriber. */
export const FIRST_NAME_PLACEHOLDER = "{{first_name}}";

export const firstNameMarkup = /<budgetly-first-name\b([^>]*)>([\s\S]*?)<\/budgetly-first-name\s*>/gi;

export function firstNameOwner(id: string) {
  return encodeURIComponent(id).replace(/'/g, "%27");
}

export function firstNameFallback(value: unknown) {
  return (typeof value === "string" ? value.trim().slice(0, FIRST_NAME_LIMIT) : "") || FIRST_NAME_FALLBACK;
}

export function firstNameAttributes(attributes: string) {
  const owner = /(?:^|\s)data-owner="([^"]+)"/i.exec(attributes)?.[1];
  const fallback = /(?:^|\s)data-fallback="([^"]*)"/i.exec(attributes)?.[1];
  return owner && fallback !== undefined ? { owner, fallback } : undefined;
}

export function supportsFirstName(type: string) {
  return ["BodyText", "BodyHeading", "EmailText", "EmailHeading"].includes(type);
}

function containsFirstName(blocks: unknown): boolean {
  return Array.isArray(blocks) && blocks.some((block) => {
    const { type, props } = block ?? {};
    if (!props || typeof props !== "object") return false;
    if (supportsFirstName(type) && typeof props.id === "string") {
      const html = props.html ?? props.inlineContent?.html;
      if (typeof html === "string" && Array.from(html.matchAll(firstNameMarkup))
        .some(([, attributes]) => firstNameAttributes(attributes)?.owner === firstNameOwner(props.id))) return true;
    }
    return Object.values(props).some(containsFirstName);
  });
}

/** A block copy keeps its words. Only the original block owns the field. */
export function postHasFirstName(...documents: ({ content: unknown; zones?: object } | undefined)[]) {
  return documents.some((document) => document && (
    containsFirstName(document.content) || Object.values(document.zones ?? {}).some(containsFirstName)
  ));
}

export function withoutPostFirstName<T>(document: T): T {
  function restore(value: unknown, key?: string): unknown {
    if (key === "html" && typeof value === "string") {
      return value.replace(firstNameMarkup, (_, _attributes, original: string) => original);
    }
    if (Array.isArray(value)) return value.map((item) => restore(item));
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, restore(item, key)]));
  }
  return restore(document) as T;
}
