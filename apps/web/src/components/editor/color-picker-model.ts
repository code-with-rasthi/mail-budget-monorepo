export type Hsv = { h: number; s: number; v: number };

const clamp = (value: number, max = 1) => Math.min(max, Math.max(0, value));

export function hexToHsv(hex: string): Hsv {
  const [r, g, b] = (hex.slice(1, 7).match(/../g) ?? ["00", "00", "00"]).map((part) => parseInt(part, 16) / 255);
  const v = Math.max(r, g, b);
  const difference = v - Math.min(r, g, b);
  let h = 0;
  if (difference) {
    h = v === r ? (g - b) / difference : v === g ? (b - r) / difference + 2 : (r - g) / difference + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: v ? difference / v : 0, v };
}

export function hsvToHex({ h, s, v }: Hsv) {
  const hue = (h % 360 + 360) % 360 / 60;
  const chroma = clamp(v) * clamp(s);
  const x = chroma * (1 - Math.abs(hue % 2 - 1));
  const channels = [[chroma, x, 0], [x, chroma, 0], [0, chroma, x], [0, x, chroma], [x, 0, chroma], [chroma, 0, x]];
  const offset = clamp(v) - chroma;
  return "#" + channels[Math.floor(hue)].map((channel) => Math.round((channel + offset) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
}

export function contrastRatio(a: string, b: string) {
  function luminance(hex: string) {
    const channels = hex.slice(1, 7).match(/../g)!.map((part) => parseInt(part, 16) / 255)
      .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  }
  const values = [luminance(a), luminance(b)].sort((left, right) => right - left);
  return (values[0] + 0.05) / (values[1] + 0.05);
}
