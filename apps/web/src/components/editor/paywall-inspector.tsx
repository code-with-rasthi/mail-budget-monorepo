"use client";

import { articlePaywall, isPaidSample, type ArticlePaywall, type PaywallCopy, type PaywallDesign, type PaywallVariant } from "@/puck/website/article-paywall";
import { InspectorSection } from "./inspector-section";
import { ColorField, Numeric, RangeField, SegmentedField, TextField } from "./style-inspector";
import switches from "./page-site-part-switches.module.css";
import styles from "./editor-shell.module.css";
import panel from "./paywall-inspector.module.css";

export type PaywallControls = {
  variant: PaywallVariant;
  onVariantChange: (variant: PaywallVariant) => void;
  preview: boolean;
  onPreviewChange: (preview: boolean) => void;
};

function Toggle({ label, checked, onChange }: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={switches.row}>
      {label}
      <span className={switches.switch}>
        <input type="checkbox" role="switch" checked={checked} onChange={(event) => onChange(event.target.checked)} />
        <span aria-hidden="true" className={switches.track} />
      </span>
    </label>
  );
}

export function PaywallInspector({
  value, onChange, variant, onVariantChange, preview, onPreviewChange,
}: PaywallControls & {
  value?: ArticlePaywall;
  onChange: (value: ArticlePaywall) => void;
}) {
  const settings = articlePaywall(value);
  const copy = settings[variant];
  const { design } = settings;
  const free = variant === "signIn";
  function editCopy(patch: Partial<PaywallCopy>) {
    onChange({ ...settings, [variant]: { ...copy, ...patch } });
    onPreviewChange(true);
  }
  function editDesign(patch: Partial<PaywallDesign>) {
    onChange({ ...settings, design: { ...design, ...patch } });
    onPreviewChange(true);
  }
  return (
    <InspectorSection title="Paywall" summary={preview ? "Preview on" : undefined}>
      <Toggle label="Preview paywall" checked={preview} onChange={onPreviewChange} />
      <SegmentedField
        label="Paywall type"
        fullWidth
        value={variant}
        options={[
          { value: "signIn", label: "Sign-in required" },
          { value: "paid", label: "Paid subscription required" },
        ]}
        onChange={(next) => {
          onVariantChange(next === "paid" ? "paid" : "signIn");
          onPreviewChange(true);
        }}
      />
      <p className={styles.pageSettingsHint}>Edit the text for each version. Both use the same styles.</p>
      {!free && <p className={styles.pageSettingsHint}>
        {isPaidSample("heading", copy.heading) || isPaidSample("description", copy.description) || isPaidSample("note", copy.note)
          ? "The plan name, price and free days here are samples. Your live website shows your real plan instead. " : ""}
        Text you write yourself is shown exactly as you wrote it, so update it when your price changes.
      </p>}
      <div className={panel.groups}>
        <InspectorSection title="Content" initiallyOpen>
          <TextField label="Heading" value={copy.heading} onChange={(heading) => editCopy({ heading })} />
          <label className={styles.pageSettingsField}>
            Description
            <textarea rows={3} value={copy.description} onChange={(event) => editCopy({ description: event.target.value })} />
          </label>
          {free && <TextField label="Email placeholder" value={copy.emailPlaceholder} onChange={(emailPlaceholder) => editCopy({ emailPlaceholder })} />}
          <TextField label="Button label" value={copy.action} onChange={(action) => editCopy({ action })} />
          <TextField label={free ? "Sign-in prompt" : "Pricing note"} value={copy.note} onChange={(note) => editCopy({ note })} />
          <TextField label="Sign-in link" value={copy.signIn} onChange={(signIn) => editCopy({ signIn })} />
          {free && <TextField label="Dismiss link" value={copy.dismiss} onChange={(dismiss) => editCopy({ dismiss })} />}
        </InspectorSection>
        <InspectorSection title="Appearance">
          <ColorField label="Paywall background" value={design.background} onChange={(background) => editDesign({ background })} />
          <ColorField label="Heading color" value={design.headingColor} onChange={(headingColor) => editDesign({ headingColor })} />
          <Numeric label="Heading size" value={design.headingSize} min={16} max={60} unit="px" onChange={(headingSize) => editDesign({ headingSize })} />
          <ColorField label="Text color" value={design.descriptionColor} onChange={(descriptionColor) => editDesign({ descriptionColor })} />
          <Numeric label="Text size" value={design.descriptionSize} min={12} max={28} unit="px" onChange={(descriptionSize) => editDesign({ descriptionSize })} />
          <ColorField label="Links" value={design.linkColor} onChange={(linkColor) => editDesign({ linkColor })} />
          <Toggle label="Show lock icon" checked={design.showLock} onChange={(showLock) => editDesign({ showLock })} />
          {design.showLock && <ColorField label="Lock icon" value={design.lockColor} onChange={(lockColor) => editDesign({ lockColor })} />}
        </InspectorSection>
        <InspectorSection title="Button">
          <ColorField label="Button background" value={design.buttonBackground} onChange={(buttonBackground) => editDesign({ buttonBackground })} />
          <ColorField label="Button text" value={design.buttonColor} onChange={(buttonColor) => editDesign({ buttonColor })} />
          <Numeric label="Button size" value={design.buttonSize} min={12} max={24} unit="px" onChange={(buttonSize) => editDesign({ buttonSize })} />
          <RangeField label="Corners" value={design.buttonRadius ?? (free ? 24 : 12)} max={40} unit="px" onChange={(buttonRadius) => editDesign({ buttonRadius })} />
        </InspectorSection>
        <InspectorSection title="Content fade">
          <Toggle label="Fade and blur" checked={design.fade} onChange={(fade) => editDesign({ fade })} />
          {design.fade && <>
            <RangeField label="Blur" value={design.blur} max={10} step={0.5} unit="px" onChange={(blur) => editDesign({ blur })} />
            <RangeField label="Fade height" value={design.fadeHeight} min={40} max={240} unit="px" onChange={(fadeHeight) => editDesign({ fadeHeight })} />
          </>}
        </InspectorSection>
        <InspectorSection title="Spacing">
          <RangeField label="Padding" value={design.padding} max={80} unit="px" onChange={(padding) => editDesign({ padding })} />
          <RangeField label="Gap" value={design.gap} max={48} unit="px" onChange={(gap) => editDesign({ gap })} />
        </InspectorSection>
      </div>
    </InspectorSection>
  );
}
