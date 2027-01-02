import { ColorField, Numeric } from "./style-inspector";
import {
  normalizeMenuTheme,
  normalizeSubscribeTheme,
  type MenuTheme,
  type SubscribeTheme,
} from "@/puck/website/widget-style";

/** Widget-owned appearance; common spacing/typography still use the responsive inspector. */
export function WidgetThemeControl({
  kind,
  value,
  onChange,
}: {
  kind: "menu" | "subscribe";
  value?: Partial<MenuTheme> | Partial<SubscribeTheme>;
  onChange: (value: Partial<MenuTheme> | Partial<SubscribeTheme>) => void;
}) {
  const normalized = kind === "menu" ? normalizeMenuTheme(value) : normalizeSubscribeTheme(value);
  const labels: Record<string, string> = {
    activeColor: "Active link color",
    hoverColor: "Link hover color",
    popupBackground: "Menu background",
    popupColor: "Menu text color",
    gap: "Link spacing",
    popupRadius: "Menu corners",
    background: "Field background",
    inputColor: "Input color",
    placeholderColor: "Placeholder color",
    buttonBackground: "Submit background",
    buttonColor: "Submit color",
    radius: "Form corners",
    buttonRadius: "Submit corners",
    inputSize: "Input font size",
    buttonSize: "Submit font size",
  };
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 10 }}>
      <small>Shared across desktop, tablet and mobile.</small>
      {Object.entries(normalized).map(([key, next]) =>
        typeof next === "number" ? (
          <Numeric
            key={key}
            label={labels[key]}
            value={next}
            min={key.endsWith("Size") ? 8 : 0}
            max={key.endsWith("Size") ? 72 : key === "gap" ? 120 : 200}
            unit="px"
            onChange={(number) => onChange({ ...value, [key]: number })}
          />
        ) : (
          <ColorField
            key={key}
            label={labels[key]}
            value={next}
            onChange={(colour) => onChange({ ...value, [key]: colour })}
          />
        ),
      )}
    </div>
  );
}
