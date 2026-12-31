import type { BlockStyle } from "./mock-data";
import type { PaddingStyle } from "@/puck/shared/padding";
import { SpacingControl } from "./spacing-control";

export function PaddingControl(props: {
  label?: string;
  value: Partial<BlockStyle>;
  onChange: (patch: Partial<PaddingStyle>) => void;
  email?: boolean;
  pixelsOnly?: boolean;
}) {
  return <SpacingControl kind="padding" {...props} />;
}
