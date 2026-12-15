"use client";

import { useId, useState } from "react";
import { MAX_PAGE_CSS_LENGTH, pageCssError } from "@/puck/website/page-custom-css";
import type { WebsiteRoot } from "@/puck/website/model";
import type { WebsiteSitePart } from "@/puck/website/page-site-parts";
import { EditorIcon } from "./editor-icon";
import { Disclosure } from "./style-inspector";
import styles from "./editor-shell.module.css";
import switchStyles from "./page-site-part-switches.module.css";

export function PageSettingsInspector({
  pageName,
  value,
  onChange,
  saveLabel,
  pagePath,
  onEditDetails,
  sitePartVisibility,
  onSitePartChange,
  onApplyCss,
}: {
  pageName: string;
  saveLabel: string;
  pagePath?: string;
  onEditDetails?: () => void;
  value: Partial<WebsiteRoot>;
  onChange: (patch: Partial<WebsiteRoot>) => void;
  sitePartVisibility?: Record<WebsiteSitePart, boolean>;
  onSitePartChange?: (part: WebsiteSitePart, show: boolean) => void;
  onApplyCss?: (css: string) => void;
}) {
  const background = value.background ?? "#FFFFFF";
  return (
    <aside
      id="editor-page-settings"
      className={styles.inspector}
      aria-label="Page settings inspector"
    >
      <div className={styles.selectionHeading}>
        <span>
          <EditorIcon name="settings" size={15} />
          <strong>{value.partOnly ? "Document settings" : "Page settings"}</strong>
        </span>
        <span className={styles.blockType}>Page</span>
      </div>
      <div className={styles.inspectorScroll}>
        <div className={styles.pageSettingsForm}>
          <p className={styles.pageSettingsContext}>{pageName}</p>
          {pagePath && (
            <div className={styles.pageSettingsField}>
              <span>Page URL</span>
              <code>{pagePath}</code>
              <button type="button" onClick={onEditDetails}>
                Edit page details
              </button>
            </div>
          )}
          {sitePartVisibility && onSitePartChange && (
            <fieldset className={switchStyles.group}>
              <legend>Header and footer</legend>
              {(["header", "footer"] as const).map((part) => (
                <label key={part} className={switchStyles.row}>
                  <span>Show {part}</span>
                  <span className={switchStyles.switch}>
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label={`Show ${part}`}
                      aria-describedby="page-parts-hint"
                      checked={sitePartVisibility[part]}
                      onChange={(event) => onSitePartChange(part, event.target.checked)}
                    />
                    <span aria-hidden="true" className={switchStyles.track} />
                  </span>
                </label>
              ))}
              <p id="page-parts-hint" className={styles.pageSettingsHint}>
                Applies only to this page. Device visibility in Advanced still applies.
              </p>
            </fieldset>
          )}
          {!value.partOnly && (
            <>
              <label className={styles.pageSettingsField} htmlFor="page-background">
                Background colour
              </label>
              <div className={styles.pageBackgroundControl}>
                <input
                  type="color"
                  aria-label="Page background colour picker"
                  value={/^#[0-9a-f]{6}$/i.test(background) ? background : "#FFFFFF"}
                  onChange={(event) => onChange({ background: event.target.value.toUpperCase() })}
                />
                <input
                  id="page-background"
                  aria-label="Page background colour"
                  type="text"
                  value={background}
                  maxLength={7}
                  spellCheck={false}
                  placeholder="#FFFFFF"
                  onChange={(event) => onChange({ background: event.target.value })}
                />
              </div>
              <p className={styles.pageSettingsHint}>
                Sets the colour behind this page’s sections.
              </p>
              <label className={styles.pageSettingsField}>
                Content width (px)
                <input
                  aria-label="Page content width"
                  type="number"
                  min={600}
                  max={1600}
                  value={value.contentWidth ?? 1120}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    if (Number.isFinite(next))
                      onChange({ contentWidth: Math.max(600, Math.min(1600, next)) });
                  }}
                />
              </label>
              <label className={styles.pageSettingsField}>
                Outside spacing (px)
                <input
                  aria-label="Page outside spacing"
                  type="number"
                  min={0}
                  max={100}
                  value={value.gutter ?? 24}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    if (Number.isFinite(next))
                      onChange({ gutter: Math.max(0, Math.min(100, next)) });
                  }}
                />
              </label>
            </>
          )}
          <label className={styles.pageSettingsField}>
            {value.partOnly ? "Document title" : "Page title"}
            <input
              aria-label={value.partOnly ? "Document title" : "Page title"}
              type="text"
              value={value.title ?? ""}
              onChange={(event) => onChange({ title: event.target.value })}
            />
          </label>
          {onApplyCss && !value.partOnly && (
            <Disclosure title="Advanced">
              <PageCustomCssField
                key={JSON.stringify([pagePath, value.customCss])}
                value={value.customCss ?? ""}
                onApply={onApplyCss}
              />
            </Disclosure>
          )}
          <p className={styles.pageSettingsHint}>
            {value.partOnly
              ? "Select a header or footer block to edit its background and style."
              : "Select a block on the canvas or in Layers to edit that block’s style."}
          </p>
        </div>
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
