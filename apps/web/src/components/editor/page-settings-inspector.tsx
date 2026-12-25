"use client";

import { useId, useState } from "react";
import { MAX_PAGE_CSS_LENGTH, pageCssError } from "@/puck/website/page-custom-css";
import type { WebsiteRoot } from "@/puck/website/model";
import type { WebsiteSitePart } from "@/puck/website/page-site-parts";
import { EditorIcon } from "./editor-icon";
import { NumberInput } from "./style-inspector";
import styles from "./editor-shell.module.css";
import switchStyles from "./page-site-part-switches.module.css";
import { type SiteAppearance } from "@/puck/website/site-appearance";
import { InspectorGroup, SiteAppearanceControls } from "./site-appearance-controls";
import controlStyles from "./site-appearance-controls.module.css";
import pageStyles from "./page-settings-inspector.module.css";
import { paletteHex, resolvePaletteColor } from "@/puck/shared/palette";
import { ColorPicker } from "./color-picker";
import { PaywallInspector, type PaywallControls } from "./paywall-inspector";

export function PageSettingsInspector({
  pageName,
  value,
  onChange,
  saveLabel,
  pagePath,
  onEditDetails,
  onEditSeo,
  allowIndexing,
  sitePartVisibility,
  onSitePartChange,
  onApplyCss,
  appearance,
  onAppearanceChange,
  paywall,
}: {
  pageName: string;
  saveLabel: string;
  pagePath?: string;
  onEditDetails?: () => void;
  onEditSeo?: () => void;
  allowIndexing?: boolean;
  value: Partial<WebsiteRoot>;
  onChange: (patch: Partial<WebsiteRoot>) => void;
  sitePartVisibility?: Record<WebsiteSitePart, boolean>;
  onSitePartChange?: (part: WebsiteSitePart, show: boolean) => void;
  onApplyCss?: (css: string) => void;
  appearance?: SiteAppearance;
  onAppearanceChange?: (appearance: SiteAppearance) => void;
  paywall?: PaywallControls;
}) {
  const background = value.background ?? "#FFFFFF";
  const resolvedBackground = resolvePaletteColor(background, appearance);
  const displayedBackground = paletteHex(resolvedBackground) ?? resolvedBackground;
  const backgroundLabel = displayedBackground === "#FFFFFF" ? "White" : displayedBackground === "#000000" ? "Black"
    : displayedBackground === "transparent" ? "Transparent" : displayedBackground;
  return (
    <aside
      id="editor-page-settings"
      className={styles.inspector}
      aria-label="Page settings inspector"
    >
      <div className={pageStyles.pageHeading}>
        <span className={pageStyles.pageIcon}><EditorIcon name={pagePath === "/" ? "home" : value.partOnly ? "settings" : "pages"} size={17} /></span>
        <div className={pageStyles.pageIdentity}>
          <strong title={pageName}>{pageName}</strong>
          <span>Nothing selected</span>
        </div>
        {onEditDetails && <button type="button" className={pageStyles.more} aria-label="Edit page details" onClick={onEditDetails}>•••</button>}
      </div>
      <div className={styles.inspectorScroll}>
        {appearance && onAppearanceChange && <SiteAppearanceControls appearance={appearance} onChange={onAppearanceChange} />}
        {!value.partOnly && (
          <InspectorGroup title="Page">
            <div className={controlStyles.row}>
              <span>Background</span>
              <ColorPicker label="Page background colour" value={background} palette={appearance} scope="site"
                onChange={(background) => onChange({ background })}
                triggerButton={{
                  className: pageStyles.backgroundButton,
                  "aria-label": "Page background colour picker",
                  children: <>
                    <span className={pageStyles.backgroundSwatch} style={{ backgroundColor: displayedBackground }} />
                    <span>{backgroundLabel}</span>
                    <EditorIcon name="chevron" size={12} />
                  </>,
                }} />
            </div>
            <label className={controlStyles.row}>
              <span>Width</span>
              <span className={controlStyles.valueControl}>
                <NumberInput label="Page content width" value={value.contentWidth ?? 1120} min={600} max={1600}
                  onChange={(contentWidth) => onChange({ contentWidth })} />
                <span>px</span>
              </span>
            </label>
          </InspectorGroup>
        )}
        {onEditSeo && (
          <button type="button" className={pageStyles.detailRow} onClick={onEditSeo}>
            <span>Google and sharing</span>
            <span className={pageStyles.detailValue}>{allowIndexing === false ? "Hidden" : "Ready"}<EditorIcon name="chevron" size={13} /></span>
          </button>
        )}
        {pagePath && onEditDetails && (
          <button type="button" className={pageStyles.detailRow} onClick={onEditDetails}>
            <span>Page address</span>
            <span className={pageStyles.detailValue}><span title={pagePath}>{pagePath}</span><EditorIcon name="chevron" size={13} /></span>
          </button>
        )}
        {paywall && (
          <PaywallInspector {...paywall} value={value.paywall} onChange={(paywall) => onChange({ paywall })} />
        )}
        {(!value.partOnly || sitePartVisibility || !onEditDetails) && (
          <InspectorGroup title="Advanced" initiallyOpen={false}>
            {!value.partOnly && (
              <label className={controlStyles.row}>
                <span>Outside spacing</span>
                <span className={controlStyles.valueControl}>
                  <NumberInput label="Page outside spacing" value={value.gutter ?? 24} min={0} max={100}
                    onChange={(gutter) => onChange({ gutter })} />
                  <span>px</span>
                </span>
              </label>
            )}
            {sitePartVisibility && onSitePartChange && (
              <fieldset className={switchStyles.group}>
                <legend>Header and footer</legend>
                {(["header", "footer"] as const).map((part) => (
                  <label key={part} className={switchStyles.row}>
                    <span>Show {part}</span>
                    <span className={switchStyles.switch}>
                      <input type="checkbox" role="switch" aria-label={`Show ${part}`} aria-describedby="page-parts-hint"
                        checked={sitePartVisibility[part]} onChange={(event) => onSitePartChange(part, event.target.checked)} />
                      <span aria-hidden="true" className={switchStyles.track} />
                    </span>
                  </label>
                ))}
                <p id="page-parts-hint" className={styles.pageSettingsHint}>
                  Applies only to this page. Device visibility in Advanced still applies.
                </p>
              </fieldset>
            )}
            {!onEditDetails && (
              <label className={styles.pageSettingsField}>
                Document title
                <input aria-label="Document title" type="text" value={value.title ?? ""}
                  onChange={(event) => onChange({ title: event.target.value })} />
              </label>
            )}
            {onApplyCss && !value.partOnly && (
              <PageCustomCssField key={JSON.stringify([pagePath, value.customCss])} value={value.customCss ?? ""} onApply={onApplyCss} />
            )}
          </InspectorGroup>
        )}
        <p className={pageStyles.selectionHint}>
          <EditorIcon name="arrow" size={14} />
          {value.partOnly ? "Select a header or footer block to change how it looks."
            : "Click anything on the page to change how it looks."}
        </p>
      </div>
      <div className={styles.inspectorFoot}>
        <span className={styles.previewDot} />
        {saveLabel}
      </div>
    </aside>
  );
}

function PageCustomCssField({ value, onApply }: { value: string; onApply: (css: string) => void }) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string>();
  const hint = useId();

  function apply() {
    const feedback = pageCssError(draft);
    setError(feedback);
    if (!feedback) onApply(draft);
  }

  return (
    <div className={styles.pageCssField}>
      <label className={styles.pageSettingsField}>
        Custom CSS
        <textarea
          value={draft}
          maxLength={MAX_PAGE_CSS_LENGTH}
          rows={9}
          spellCheck={false}
          autoCapitalize="off"
          aria-describedby={hint}
          aria-invalid={error ? true : undefined}
          placeholder=".my-section { letter-spacing: 0.02em; }"
          onChange={(event) => {
            setDraft(event.target.value);
            setError(undefined);
          }}
        />
      </label>
      <p id={hint} className={styles.pageSettingsHint}>
        Target classes from Advanced → Attributes. Use @container for canvas widths.
      </p>
      {error && (
        <p role="alert" className={styles.pageCssError}>
          {error}
        </p>
      )}
      <button type="button" onClick={apply} disabled={draft === value}>
        Apply CSS
      </button>
    </div>
  );
}
