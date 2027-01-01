"use client";
import type { ComponentProps } from "react";
import { ColorField, StyleInspector } from "../components/editor/style-inspector";
import { PaddingControl } from "../components/editor/padding-control";
import type { BodyProps, BodyStyle } from "./model";
import { bodyButtonStyle, changeBodyButton, normalizedBodyStyle } from "./render";

/** The email layout's Button panel, for a Button in an article. */
export function BodyButtonInspector({ value, onChange, ...panel }: {
  value: BodyProps["BodyButton"];
  onChange: (patch: Record<string, unknown>) => void;
} & Pick<ComponentProps<typeof StyleInspector>, "block" | "contextLabel" | "actions" | "saveLabel">) {
  const row = normalizedBodyStyle(value.style);
  const changeRow = (patch: Partial<BodyStyle>) => onChange({ style: { ...value.style, ...patch } });
  return (
    <StyleInspector
      {...panel}
      email
      blockType="EmailButton"
      value={bodyButtonStyle(value)}
      onChange={(patch) => onChange(changeBodyButton(value.style, patch))}
      content={{ name: value.name }}
      onContentChange={onChange}
      buttonDestination={{ value: { href: value.href }, onSave: ({ href }) => onChange({ href }) }}
      buttonLinkHint={value.href.trim() ? undefined
        : "Add a link. Without one, the button is hidden on your website and opens the post in emails."}
      margin={
        <>
          <PaddingControl label="Margin" value={row} email onChange={changeRow} />
          <ColorField label="Behind button" value={value.style.background ?? row.background} allowTransparent
            onChange={(background) => changeRow({ background })} />
        </>
      }
    />
  );
}
