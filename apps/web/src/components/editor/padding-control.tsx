import type { BlockStyle } from "./mock-data";
import type { PaddingStyle } from "@/puck/shared/padding";
import { SpacingControl } from "./spacing-control";

export function PaddingControl(props: {
  value: BlockStyle;
  onChange: (patch: Partial<PaddingStyle>) => void;
  email: boolean;
}) {
  return <SpacingControl kind="padding" {...props} />;
}
