"use client";

import { createContext, createElement, useContext, type ComponentProps, type ComponentType } from "react";
import type { editorTools } from "./provide-editor-tools";

type ToolProps = { [Name in keyof typeof editorTools]: ComponentProps<(typeof editorTools)[Name]> };
type Tools = { [Name in keyof ToolProps]: ComponentType<ToolProps[Name]> };

export const EditorToolsContext = createContext<Tools | null>(null);

function editorSlot<Name extends keyof Tools>(name: Name) {
  return function EditorSlot(props: ToolProps[Name]) {
    const tools = useContext(EditorToolsContext);
    // The slot and the registered component take the same props for this key.
    const Tool = tools?.[name] as ComponentType<object> | undefined;
    return Tool ? createElement(Tool, props as object) : null;
  };
}

export const ButtonHoverControl = editorSlot("ButtonHoverControl");
export const ButtonIconPicker = editorSlot("ButtonIconPicker");
export const ButtonIconStyleControl = editorSlot("ButtonIconStyleControl");
export const CodeField = editorSlot("CodeField");
export const ColorPicker = editorSlot("ColorPicker");
export const EditableCopy = editorSlot("EditableCopy");
export const EditableImage = editorSlot("EditableImage");
export const InspectorFields = editorSlot("InspectorFields");
export const LinkField = editorSlot("LinkField");
export const MenuDestinationField = editorSlot("MenuDestinationField");
export const Numeric = editorSlot("Numeric");
export const SelectField = editorSlot("SelectField");
export const TextField = editorSlot("TextField");
export const WebsiteFormInspector = editorSlot("WebsiteFormInspector");
export const WidgetThemeControl = editorSlot("WidgetThemeControl");

export function puckColorField(label: string, allowTransparent = false) {
  return {
    type: "custom" as const, label,
    render: ({ value, onChange, readOnly }: { value?: string; onChange: (value: string) => void; readOnly?: boolean }) =>
      <ColorPicker value={value} onChange={onChange} label={label} disabled={readOnly} allowTransparent={allowTransparent} />,
  };
}
