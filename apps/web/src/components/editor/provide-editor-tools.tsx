"use client";

import type { ReactNode } from "react";
import { WebsiteFormInspector } from "@/puck/website/form-inspector";
import { ButtonHoverControl, ButtonIconPicker, ButtonIconStyleControl } from "./button-controls";
import { ColorPicker } from "./color-picker";
import { EditableImage } from "./editable-image";
import { EditorToolsContext } from "./editor-slots";
import { EditableCopy } from "./editable-copy";
import { LinkField } from "./link-picker";
import { MenuDestinationField } from "./menu-destination-field";
import { InspectorFields } from "./responsive-inspector";
import { Numeric, SelectField, TextField } from "./style-inspector";
import { WidgetThemeControl } from "./widget-theme-control";
import shell from "./editor-shell.module.css";

function CodeField({ label, limit, value, onChange }: {
  label: string;
  limit: number;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className={shell.stackedField}>
      <span>{label}</span>
      <textarea value={value} maxLength={limit} spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        style={{ minHeight: 200, font: "12px/1.6 monospace" }} />
    </label>
  );
}

export const editorTools = {
  ButtonHoverControl,
  ButtonIconPicker,
  ButtonIconStyleControl,
  CodeField,
  ColorPicker,
  EditableCopy,
  EditableImage,
  InspectorFields,
  LinkField,
  MenuDestinationField,
  Numeric,
  SelectField,
  TextField,
  WebsiteFormInspector,
  WidgetThemeControl,
};

export function EditorToolsProvider({ children }: { children: ReactNode }) {
  return <EditorToolsContext.Provider value={editorTools}>{children}</EditorToolsContext.Provider>;
}
