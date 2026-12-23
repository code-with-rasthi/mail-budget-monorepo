"use client";
import { createContext, useContext, type ReactNode } from "react";
import type { BlockStyle } from "./mock-data";
import { EditorIcon } from "./editor-icon";
import { InspectorSection } from "./inspector-section";
import {
  RESPONSIVE_GROUPS,
  hasResponsiveOverride,
  resetResponsiveStyle,
  type ResponsiveGroup,
  type WebsiteDevice,
} from "@/puck/shared/responsive-style";
import styles from "./editor-shell.module.css";

export const ResponsiveInspectorContext = createContext<{
  enabled: boolean;
  device: WebsiteDevice;
  setDevice: (device: WebsiteDevice) => void;
  raw?: BlockStyle;
  write?: (patch: Partial<BlockStyle>) => void;
}>({ enabled: false, device: "desktop", setDevice: () => {} });
export const useResponsiveInspector = () => useContext(ResponsiveInspectorContext);
export const deviceLabel = (device: WebsiteDevice) =>
  device.charAt(0).toUpperCase() + device.slice(1);
export const deviceIcon = (device: WebsiteDevice) => (device === "mobile" ? "phone" : device);

export function DeviceDropdown({ label = "Style device" }: { label?: string }) {
  const { device, setDevice } = useResponsiveInspector();
  return (
    <label
      className={styles.responsiveDevice}
      title="Changes the canvas and all responsive controls"
    >
      <EditorIcon name={deviceIcon(device)} size={13} />
      <select
        aria-label={label}
        value={device}
        onChange={(e) => setDevice(e.target.value as WebsiteDevice)}
      >
        <option value="desktop">Desktop</option>
        <option value="tablet">Tablet</option>
        <option value="mobile">Mobile</option>
      </select>
      <EditorIcon name="chevron" size={10} />
    </label>
  );
}

export function DeviceSettingsBar() {
  const { enabled, device, raw, write } = useResponsiveInspector();
  if (!enabled || !raw || !write) return null;
  const keys = [...new Set(Object.values(RESPONSIVE_GROUPS).flat())];
  const own = hasResponsiveOverride(raw, device, keys);
  return (
    <div className={styles.deviceSettingsBar}>
      <DeviceDropdown label="Editing device" />
      {device !== "desktop" && (
        <button
          type="button"
          className={styles.resetResponsive}
          disabled={!own}
          title="Reset all style overrides for this device. Content and visibility stay unchanged."
          aria-label={`Reset all ${device} styles`}
          onClick={() => write(resetResponsiveStyle(raw, device, keys))}
        >
          ↺ Reset device
        </button>
      )}
    </div>
  );
}
export function ResponsiveGroupControl({ group }: { group: ResponsiveGroup }) {
  const { enabled, device, raw, write } = useResponsiveInspector();
  if (!enabled || !raw || !write) return null;
  const own = hasResponsiveOverride(raw, device, RESPONSIVE_GROUPS[group]);
  return (
    <div className={styles.responsiveGroup}>
      <DeviceDropdown label={`${group} device`} />
      {device !== "desktop" && (
        <button
          type="button"
          className={styles.resetResponsive}
          disabled={!own}
          aria-label={`Reset ${device} ${group.toLowerCase()}`}
          title="Remove overrides and inherit"
          onClick={() => write(resetResponsiveStyle(raw, device, RESPONSIVE_GROUPS[group]))}
        >
          ↺ Reset
        </button>
      )}
      <small>
        {device === "desktop"
          ? "Base styles"
          : own
            ? "Custom styles"
            : `Inherits ${device === "tablet" ? "desktop" : "tablet / desktop"}`}
      </small>
    </div>
  );
}

// Widget-specific fields keep their native Puck editing/validation, grouped by purpose.
const visual = new Set([
  "theme",
  "settings",
  "layout",
  "options",
  "accentColor",
  "cardRadius",
  "avatarSize",
  "frameHeight",
  "mobileHeight",
  "compact",
  "iconStyle",
  "hover",
  "chipStyle",
  "stepButtonStyle",
  "stepProgress",
  "stepHeading",
]);
export function InspectorFields({ fields }: { fields: Partial<Record<string, ReactNode>> }) {
  const groups = new Map<string, [string, ReactNode][]>();
  for (const [key, field] of Object.entries(fields)) {
    if (
      field == null ||
      [
        "name",
        "style",
        "anchor",
        "cssClass",
        "text",
        "src",
        "level",
        "inlineContent",
        "content",
        "columnLayout",
      ].includes(key)
    )
      continue;
    // Slot fields render through the Layers and canvas. Custom fields and
    // native object/array fields continue using Puck's own editors.
    const title =
      key === "hover"
        ? "When the mouse is over it"
        : ["icon", "iconStyle", "pageId", "newTab", "href"].includes(key)
          ? "Link and icon"
          : visual.has(key)
            ? "Appearance"
            : "Widget content";
    const entries = groups.get(title) ?? [];
    entries.push([key, field]);
    groups.set(title, entries);
  }
  return (
    <>
      {[...groups].map(([title, entries]) => (
        <InspectorSection
          key={title}
          title={title}
          initiallyOpen={title === "Widget content" || title === "When the mouse is over it"}
        >
          <div className={styles.widgetFields}>
            {entries.map(([key, field]) => (
              <div key={key}>{field}</div>
            ))}
          </div>
        </InspectorSection>
      ))}
    </>
  );
}
