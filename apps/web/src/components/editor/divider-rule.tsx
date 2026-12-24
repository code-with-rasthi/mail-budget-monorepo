import type { CSSProperties } from "react";
import { dividerLabel, dividerPaint, type DividerPaint } from "@/puck/shared/divider";

export function DividerRule({ label, value, className, style }: {
  label?: string;
  value: DividerPaint;
  className?: string;
  style?: CSSProperties;
}) {
  const text = dividerLabel(label);
  const { pattern, width, thickness, color } = dividerPaint(value);
  const borderTop = `var(--divider-stroke, ${thickness}px ${pattern} ${color})`;
  const ruleWidth = `var(--divider-width, ${width}%)`;
  const line = <div style={{ borderTop }} />;

  return (
    <div className={className} style={style}>
      {text ? (
        <table role="presentation" cellSpacing={0} cellPadding={0}
          style={{ width: ruleWidth, margin: "0 auto", borderSpacing: 0 }}>
          <tbody><tr>
            <td style={{ width: "50%", verticalAlign: "middle" }}>{line}</td>
            <td style={{ textAlign: "center", verticalAlign: "middle", padding: "0 12px", wordBreak: "normal", overflowWrap: "break-word" }}>{text}</td>
            <td style={{ width: "50%", verticalAlign: "middle" }}>{line}</td>
          </tr></tbody>
        </table>
      ) : <hr style={{ border: 0, borderTop, width: ruleWidth, margin: "0 auto" }} />}
    </div>
  );
}
