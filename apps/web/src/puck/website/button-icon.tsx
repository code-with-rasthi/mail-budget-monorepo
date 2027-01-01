import type { CSSProperties } from "react";
import { BUTTON_ICONS, normalizeButtonIcon } from "./button-icons";
import {
  buttonIconVariables,
  normalizeButtonIconStyle,
  type ButtonIconStyle,
} from "./button-style";
import styles from "./website-blocks.module.css";

export function ButtonIconGlyph({ name, className }: { name: unknown; className?: string }) {
  const id = normalizeButtonIcon(name);
  const icon = BUTTON_ICONS.find((item) => item.id === id);
  if (!icon) return null;
  return (
    <svg
      className={className}
      width={20}
      height={20}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {icon.paths.map((path, index) => (
        <path key={index} d={path} />
      ))}
    </svg>
  );
}
export function ButtonContent({
  label,
  icon,
  iconStyle,
}: {
  label: string;
  icon?: unknown;
  iconStyle?: Partial<ButtonIconStyle>;
}) {
  if (normalizeButtonIcon(icon) === "none")
    return label && <span className={styles.buttonLabel}>{label}</span>;
  const style = normalizeButtonIconStyle(iconStyle);
  const glyph = <ButtonIconGlyph name={icon} className={styles.buttonIcon} />;
  return (
    <span className={styles.buttonContents} style={buttonIconVariables(iconStyle) as CSSProperties}>
      {style.position === "before" && glyph}
      {label && <span className={styles.buttonLabel}>{label}</span>}
      {style.position === "after" && glyph}
    </span>
  );
}
