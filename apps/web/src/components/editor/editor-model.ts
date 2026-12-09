import type { Data, InitialHistory, UiState } from "@puckeditor/core";
import type { BlockKind } from "./mock-data";

export type EditorBlockOption = {
  type: string;
  kind: BlockKind;
  name: string;
  description: string;
  slots?: string[];
};
export type EditorTemplate = {
  id: string;
  name: string;
  tone: string;
  description: string;
};
// Inactive-mode snapshots are only used to remount Puck; Puck owns the active document.
export type EditorSession = {
  data: Data;
  ui: Partial<UiState>;
  history?: InitialHistory;
};
