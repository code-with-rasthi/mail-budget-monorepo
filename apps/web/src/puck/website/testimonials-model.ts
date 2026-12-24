import { isPaintHex } from "../shared/palette.ts";
export type Testimonial = {
  quote: string;
  name: string;
  role: string;
  image: string;
  logo: string;
};
export type TestimonialTheme = {
  variant: "centered" | "cards";
  align: "left" | "center" | "right";
  background: string;
  borderColor: string;
  borderWidth: number;
  radius: number;
  padding: number;
  quoteColor: string;
  quoteSize: number;
  authorColor: string;
  authorSize: number;
  roleColor: string;
  roleSize: number;
  imageSize: number;
  imageShape: "circle" | "square";
  showQuoteMark: boolean;
};
export const defaultTestimonialTheme: TestimonialTheme = {
  variant: "centered",
  align: "center",
  background: "#FFFFFF",
  borderColor: "#DAE8F5",
  borderWidth: 0,
  radius: 12,
  padding: 28,
  quoteColor: "#102B50",
  quoteSize: 18,
  authorColor: "#102B50",
  authorSize: 16,
  roleColor: "#71819A",
  roleSize: 12,
  imageSize: 48,
  imageShape: "circle",
  showQuoteMark: true,
};
export const sampleTestimonials: Testimonial[] = [
  {
    name: "Sample Partner One",
    role: "Example company",
    quote:
      "Sample testimonial: share what your partner valued about working with your publication.",
    image: "",
    logo: "",
  },
  {
    name: "Sample Partner Two",
    role: "Example company",
    quote:
      "Sample testimonial: describe the collaboration and replace this text with an approved partner quote.",
    image: "",
    logo: "",
  },
  {
    name: "Sample Partner Three",
    role: "Example company",
    quote: "Sample testimonial: add a short, specific story from one of your partners.",
    image: "",
    logo: "",
  },
];
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
export function validTestimonials(value: unknown): value is Testimonial[] {
  return (
    Array.isArray(value) &&
    value.length <= 30 &&
    value.every(
      (item) =>
        object(item) &&
        ["quote", "name", "role", "image", "logo"].every(
          (key) =>
            typeof item[key] === "string" &&
            (item[key] as string).length <=
              (key === "quote" ? 5000 : ["image", "logo"].includes(key) ? 4096 : 200),
        ),
    )
  );
}
export function normalizeTestimonialTheme(
  source: Partial<TestimonialTheme> = {},
): TestimonialTheme {
  const value = { ...defaultTestimonialTheme };
  for (const key of [
    "background",
    "borderColor",
    "quoteColor",
    "authorColor",
    "roleColor",
  ] as const)
    if (isPaintHex(source[key])) value[key] = source[key]!;
  if (source.background === "transparent") value.background = "transparent";
  for (const [key, min, max] of [
    ["borderWidth", 0, 6],
    ["radius", 0, 80],
    ["padding", 0, 80],
    ["quoteSize", 12, 48],
    ["authorSize", 10, 30],
    ["roleSize", 10, 24],
    ["imageSize", 24, 120],
  ] as const) {
    const number = source[key];
    if (typeof number === "number" && Number.isFinite(number))
      value[key] = Math.max(min, Math.min(max, number));
  }
  value.variant = source.variant === "cards" ? "cards" : "centered";
  value.align = ["left", "center", "right"].includes(source.align || "") ? source.align! : "center";
  value.imageShape = source.imageShape === "square" ? "square" : "circle";
  value.showQuoteMark = source.showQuoteMark !== false;
  return value;
}
