import type { BlockStyle } from "./mock-data";
import { PaddingControl } from "./padding-control";
import { emailButtonMargin } from "@/puck/newsletter/email-style";
import { PADDING_SIDES } from "@/puck/shared/padding";

/** The email layout keeps a Button's Margin in its own fields. Its padding is the space inside. */
export function EmailButtonMargin({ value, onChange }: {
  value: Partial<BlockStyle>;
  onChange: (patch: Partial<BlockStyle>) => void;
}) {
  const margin = emailButtonMargin(value);
  return (
    <PaddingControl
      label="Margin"
      pixelsOnly
      value={{
        paddingLinked: value.marginLinked,
        ...Object.fromEntries(PADDING_SIDES.map((side) => [`padding${side}`, margin[side]])),
      }}
      onChange={(patch) => onChange(Object.fromEntries(
        [...PADDING_SIDES, "Linked"].filter((key) => `padding${key}` in patch)
          .map((key) => [`margin${key}`, patch[`padding${key}` as "padding"]]),
      ))}
    />
  );
}
