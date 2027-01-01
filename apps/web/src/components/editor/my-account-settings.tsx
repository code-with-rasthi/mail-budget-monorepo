"use client";

import { InspectorSection } from "./inspector-section";
import { ColorMenuField } from "./color-picker";
import { Numeric, TextField } from "./style-inspector";
import { currentLabels, type AccountPanelProps, type AccountPreviewState } from "./my-account-model";
import shell from "./editor-shell.module.css";
import styles from "./my-account.module.css";

export function AccountPreviewSwitch({ value, onChange }: {
  value: AccountPreviewState;
  onChange: (state: AccountPreviewState) => void;
}) {
  return (
    <div className={styles.previewSwitch}>
      <span>Preview as</span>
      <div className={shell.inspectorSegments} role="group" aria-label="Preview as subscriber">
        <button type="button" aria-pressed={value === "signed-out"} onClick={() => onChange("signed-out")}>Signed out</button>
        <button type="button" aria-pressed={value === "free"} onClick={() => onChange("free")}>Free</button>
        <button type="button" aria-pressed={value === "paid"} onClick={() => onChange("paid")}>Paid</button>
      </div>
    </div>
  );
}

const labelFields = [
  ["profile", "Profile heading"], ["name", "Name"], ["email", "Email address"],
  ["subscription", "Subscription heading"], ["plan", "Plan"], ["status", "Status"],
  ["updateCard", "Update card"], ["cancel", "Cancel plan"],
  ["emails", "Email updates heading"], ["unsubscribe", "Unsubscribe"],
  ["signOut", "Sign out"],
] as const;

export function AccountPanelSettings({ panel, onChange }: {
  panel: AccountPanelProps;
  onChange: (patch: Partial<AccountPanelProps>) => void;
}) {
  const { design } = panel;
  const labels = currentLabels(panel.labels);
  const edit = (patch: Partial<AccountPanelProps["design"]>) => onChange({ design: { ...design, ...patch } });
  return (
    <>
      <InspectorSection title="Account labels">
        {labelFields.map(([key, label]) => (
          <TextField key={key} label={label} value={labels[key]}
            onChange={(value) => onChange({ labels: { ...labels, [key]: value.slice(0, 120) } })} />
        ))}
      </InspectorSection>
      <InspectorSection title="Account style" initiallyOpen>
        <ColorMenuField label="Headings" value={design.headingColor} onChange={(headingColor) => edit({ headingColor })} />
        <Numeric label="Heading size" value={design.headingSize} min={12} max={48} unit="px" onChange={(headingSize) => edit({ headingSize })} />
        <ColorMenuField label="Labels" value={design.labelColor} onChange={(labelColor) => edit({ labelColor })} />
        <ColorMenuField label="Dividers" value={design.dividerColor} onChange={(dividerColor) => edit({ dividerColor })} />
        <Numeric label="Section spacing" value={design.sectionGap} min={0} max={80} unit="px" onChange={(sectionGap) => edit({ sectionGap })} />
      </InspectorSection>
      <InspectorSection title="Buttons">
        <ColorMenuField label="Sign out fill" value={design.buttonBackground} onChange={(buttonBackground) => edit({ buttonBackground })} />
        <ColorMenuField label="Sign out text" value={design.buttonColor} onChange={(buttonColor) => edit({ buttonColor })} />
        <ColorMenuField label="Other actions" value={design.actionColor} onChange={(actionColor) => edit({ actionColor })} />
        <Numeric label="Text size" value={design.buttonSize} min={10} max={32} unit="px" onChange={(buttonSize) => edit({ buttonSize })} />
        <Numeric label="Corners" value={design.buttonRadius} min={0} max={100} unit="px" onChange={(buttonRadius) => edit({ buttonRadius })} />
      </InspectorSection>
    </>
  );
}
