"use client";

import type { Config, PuckContext } from "@puckeditor/core";
import { useState, type CSSProperties } from "react";
import { useSiteAppearance, useWebsiteEnvironment } from "@/puck/website/environment";
import { resolveSiteBlockStyle, resolveSitePaint } from "@/puck/website/site-appearance";
import { BlockFrame } from "@/puck/website/widgets";
import { signOutReader, stopEmails } from "@/lib/reader-sign-in";
import { accountDetails } from "@/sites/reader-account";
import { PlanActions } from "@/sites/plan-actions";
import { SignInForm } from "@/sites/sign-in-form";
import { InspectorSection } from "./inspector-section";
import { ColorMenuField } from "./color-picker";
import { Numeric, TextField } from "./style-inspector";
import { ACCOUNT_PANEL, currentLabels, type AccountPanelProps, type AccountPreviewState } from "./my-account-model";
import { SIGN_IN_FORM, signInModalFromHeader, type SignInFormProps } from "./sign-in-modal-model";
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

function AccountPanel({ id, name, style, labels: savedLabels, design, puck }: AccountPanelProps & {
  id: string;
  puck: PuckContext;
}) {
  const { account, accountTier, parts, previewSignedOutAccount, published, publicationName, publicationSlug } = useWebsiteEnvironment();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const appearance = useSiteAppearance();
  const frameStyle = appearance ? resolveSiteBlockStyle(style, appearance, ACCOUNT_PANEL) : style;
  if ((previewSignedOutAccount || (published && !account)) && parts) {
    const form = signInModalFromHeader(parts.header).content.find(({ type }) => type === SIGN_IN_FORM);
    return (
      <BlockFrame id={id} name={name} puck={puck} style={frameStyle}>
        <h2>Sign in to your account</h2>
        {form && <SignInForm {...form.props as SignInFormProps} formLabel="Sign in" />}
      </BlockFrame>
    );
  }
  const colors = appearance ? resolveSitePaint(design, appearance) : design;
  const labels = currentLabels(savedLabels);
  const paid = accountTier === "paid";
  const details = account ? accountDetails(account) : { plan: paid ? "Paid" : "Free", status: "Active" };
  const subscribed = account?.subscribed ?? true;
  /** The account page shows only what the server says, so it is loaded again after a change. */
  async function change(action: () => Promise<void>, destination: string) {
    setBusy(true);
    setProblem("");
    try {
      await action();
      window.location.assign(destination);
    } catch (error) {
      setProblem((error as Error).message);
      setBusy(false);
    }
  }
  const variables = {
    "--account-heading": colors.headingColor,
    "--account-heading-size": design.headingSize + "px",
    "--account-label": colors.labelColor,
    "--account-divider": colors.dividerColor,
    "--account-gap": design.sectionGap + "px",
    "--account-button": colors.buttonBackground,
    "--account-button-text": colors.buttonColor,
    "--account-button-radius": design.buttonRadius + "px",
    "--account-button-size": design.buttonSize + "px",
    "--account-action": colors.actionColor,
  } as CSSProperties;
  return (
    <BlockFrame id={id} name={name} puck={puck} style={frameStyle}>
      <div className={styles.panel} style={variables}>
        <section>
          <div className={styles.sectionTitle}>
            <h2>{labels.profile}</h2>
            {!account && <span className={styles.sample}>Sample data</span>}
          </div>
          <dl className={styles.details}>
            {(!account || account.name) && <div><dt>{labels.name}</dt><dd>{account?.name ?? "Sample reader"}</dd></div>}
            <div><dt>{labels.email}</dt><dd>{account?.email ?? "reader@example.com"}</dd></div>
          </dl>
        </section>
        <section>
          <h2>{labels.subscription}</h2>
          <dl className={styles.details}>
            <div><dt>{labels.plan}</dt><dd>{details.plan}</dd></div>
            <div><dt>{labels.status}</dt><dd>{details.status}</dd></div>
          </dl>
          {account?.plan && <PlanActions plan={account.plan} labels={labels} publicationName={publicationName} />}
          {paid && !account && <div className={styles.planActions}>
            <button type="button" disabled className={styles.action}>{labels.updateCard}</button>
            <button type="button" disabled className={styles.action}>{labels.cancel}</button>
          </div>}
        </section>
        <section className={styles.row}>
          <div>
            <h2>{labels.emails}</h2>
            <span>{subscribed ? "Subscribed" : "Not subscribed"}</span>
          </div>
          {subscribed && <button type="button" disabled={!account || busy} className={styles.action}
            onClick={() => void change(stopEmails, window.location.pathname)}>{labels.unsubscribe}</button>}
        </section>
        <div className={styles.signOut}>
          <button type="button" disabled={!account || busy}
            onClick={() => void change(() => signOutReader(publicationSlug!), "/")}>{labels.signOut}</button>
          {problem && <p role="alert">{problem}</p>}
        </div>
      </div>
    </BlockFrame>
  );
}

/** The account panel belongs only to this page. In the editor its subscriber details are samples. */
export function accountPageConfig(website: Config): Config {
  return {
    ...website,
    components: {
      ...website.components,
      [ACCOUNT_PANEL]: {
        label: "Account panel",
        inline: true,
        permissions: { insert: false, delete: false, duplicate: false, drag: false },
        render: ({ id, puck, ...props }) => <AccountPanel id={id} puck={puck} {...props as AccountPanelProps} />,
      },
    },
  };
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
