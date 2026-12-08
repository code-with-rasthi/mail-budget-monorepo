import type { BlockStyle } from "./mock-data";
import { SpacingControl } from "./spacing-control";

export function PaddingControl(props: {
  value: BlockStyle;
  onChange: (patch: Partial<BlockStyle>) => void;
  email: boolean;
}) {
  return <SpacingControl kind="padding" {...props} />;
}
