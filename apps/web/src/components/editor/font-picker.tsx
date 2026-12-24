"use client";

import { createContext, useContext, useId, useState } from "react";
import { useEmailAppearance } from "@/puck/newsletter/email-appearance-context";
import { SITE_FONTS, siteFontStack, type SiteFont } from "@/puck/website/site-appearance";
import { emailFont } from "@/puck/newsletter/email-appearance";
import { useSiteAppearanceInspector } from "./site-appearance-context";
import { EditorIcon } from "./editor-icon";
import { PickerPopover, PickerTrigger } from "./picker-popover";
import shell from "./editor-shell.module.css";
import styles from "./picker-popover.module.css";

export const UsedFontsContext = createContext<readonly string[]>([]);

export function fontsInDocument(value: unknown) {
  const fonts = new Set<string>();
  function visit(node: unknown) {
    if (!node || typeof node !== "object") return;
    for (const [key, child] of Object.entries(node)) {
      if (["font", "headingFont", "bodyFont"].includes(key) && typeof child === "string")
        fonts.add(child);
      else if (key === "html" && typeof child === "string") {
        for (const [, font] of child.matchAll(/data-budgetly-font="([^"<>]+)"/g)) fonts.add(font);
      } else if (typeof child === "object") visit(child);
    }
  }
  visit(value);
  return [...fonts];
}

type FontPickerProps = {
  label?: string;
  value: string;
  fonts: readonly string[];
  onChange: (font: string) => void;
  defaultOption?: { value: string; label: string };
  displayFont?: string;
  scope?: "site" | "email";
  compact?: boolean;
  disabled?: boolean;
};

export function FontPicker({
  label = "Font family",
  value,
  fonts,
  onChange,
  defaultOption,
  displayFont,
  scope,
  compact,
  disabled,
}: FontPickerProps) {
  const id = useId();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [search, setSearch] = useState("");
  const site = useSiteAppearanceInspector();
  const email = useEmailAppearance();
  const isEmail = scope ? scope === "email" : !!email;
  const appearance = isEmail ? email : site;
  const used = useContext(UsedFontsContext);
  const available = [
    ...new Set([...fonts, ...(value && value !== defaultOption?.value ? [value] : [])]),
  ];
  const usedSet = new Set([
    ...used,
    appearance?.headingFont,
    appearance?.bodyFont,
    value,
    displayFont,
  ]);
  const matches = (font: string) => font.toLowerCase().includes(search.trim().toLowerCase());
  const recent = available.filter((font) => usedSet.has(font) && matches(font));
  const catalog = available.filter((font) => !usedSet.has(font) && matches(font));
  const showDefault = defaultOption && matches(defaultOption.label);
  function choose(font: string) {
    setAnchor(null);
    onChange(font);
  }
  function row(font: string, name = font) {
    const family = isEmail
      ? emailFont(font, true)
      : SITE_FONTS.includes(font as SiteFont)
        ? siteFontStack(font as SiteFont)
        : undefined;
    return (
      <button
        key={font}
        type="button"
        className={styles.option}
        aria-pressed={value === font}
        style={{ fontFamily: family }}
        onClick={() => choose(font)}
      >
        <span>{name}</span>
        {value === font && <EditorIcon name="check" size={14} />}
      </button>
    );
  }
  return (
    <>
      <PickerTrigger
        label={label}
        value={
          displayFont ||
          (defaultOption && value === defaultOption.value ? defaultOption.label : value) ||
          "Choose font"
        }
        open={!!anchor}
        id={id}
        compact={compact}
        disabled={disabled}
        preserveFocus={compact}
        onOpen={(button) => {
          setSearch("");
          setAnchor(anchor ? null : button);
        }}
      />
      {anchor && (
        <PickerPopover id={id} anchor={anchor} title="Font" onClose={() => setAnchor(null)}>
          <label className={styles.search}>
            <EditorIcon name="search" size={15} />
            <input
              type="search"
              data-picker-focus
              aria-label="Search fonts"
              placeholder="Search fonts"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          {!!recent.length && (
            <div>
              <div className={styles.groupLabel}>
                {isEmail ? "Used in this email" : "Used on this site"}
              </div>
              <div className={styles.options}>{recent.map((font) => row(font))}</div>
            </div>
          )}
          {(showDefault || catalog.length > 0) && (
            <div>
              <div className={styles.groupLabel}>All fonts</div>
              <div className={styles.options}>
                {showDefault && row(defaultOption.value, defaultOption.label)}
                {catalog.map((font) => row(font))}
              </div>
            </div>
          )}
          {!showDefault && !catalog.length && !recent.length && (
            <p className={styles.empty}>No matching fonts.</p>
          )}
        </PickerPopover>
      )}
    </>
  );
}

export function FontField(props: FontPickerProps & { fieldLabel?: string }) {
  return (
    <div className={shell.fieldRow}>
      <span>{props.fieldLabel ?? props.label ?? "Font"}</span>
      <FontPicker {...props} />
    </div>
  );
}
