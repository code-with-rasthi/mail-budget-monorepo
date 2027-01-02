/** Settings with their own place in the panel or on the canvas, so the widget's field list skips them. */
export const FIELDS_SHOWN_ELSEWHERE = [
  "name", "style", "anchor", "cssClass", "text", "src", "level", "inlineContent", "content", "columnLayout",
];

/** A choice between true and false is an on/off switch. */
export const isOnOff = (options: readonly { value?: unknown }[]) =>
  options.length === 2 && options.every(({ value }) => typeof value === "boolean");

/** Pages saved before a setting existed don't hold a value for it, and show the widget's default. */
export function switchedOn(value: unknown, defaults: unknown, name: string) {
  const fallback = name.split(".").reduce<unknown>(
    (parent, key) => (parent && typeof parent === "object" ? (parent as Record<string, unknown>)[key] : undefined),
    defaults,
  );
  return (value ?? fallback) === true;
}
