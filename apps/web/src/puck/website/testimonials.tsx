"use client";
/* eslint-disable @next/next/no-img-element */
import type { ComponentProps, CSSProperties } from "react";
import type { Config, Fields } from "@puckeditor/core";
import { BlockFrame, CustomCarousel } from "./widgets";
import {
  websiteStyle,
  defaultCarousel,
  type CarouselSettings,
  type WebsiteProps,
  type WebsiteRoot,
} from "./model";
import { safeBackgroundImage } from "./background";
import {
  normalizeTestimonialTheme,
  defaultTestimonialTheme,
  sampleTestimonials,
  type Testimonial,
  type TestimonialTheme,
} from "./testimonials-model";
import carouselStyles from "./website-blocks.module.css";
import styles from "./testimonials.module.css";

function TestimonialsWidget({
  items,
  theme,
  settings,
  ...props
}: Omit<ComponentProps<typeof BlockFrame>, "children"> & {
  items: Testimonial[];
  theme: TestimonialTheme;
  settings: Omit<CarouselSettings, "layout" | "cardRadius">;
}) {
  const value = normalizeTestimonialTheme(theme);
  const count = (number: number, max: number) =>
    Math.max(1, Math.min(max, Number.isFinite(number) ? Math.round(number) : 1));
  const carousel = {
    ...defaultCarousel,
    ...settings,
    layout: "equal" as const,
    visible: count(settings.visible, 3),
    mobileVisible: count(settings.mobileVisible, 2),
  };
  return (
    <BlockFrame {...props}>
      <div
        className={styles.testimonials}
        data-variant={value.variant}
        style={
          {
            "--quote-color": value.quoteColor,
            "--quote-size": `${value.quoteSize}px`,
            "--author-color": value.authorColor,
            "--author-size": `${value.authorSize}px`,
            "--role-color": value.roleColor,
            "--role-size": `${value.roleSize}px`,
            textAlign: value.align,
          } as CSSProperties
        }
      >
        {!items.length ? (
          <p>Add a testimonial in Content.</p>
        ) : (
          <CustomCarousel
            settings={carousel}
            label="Testimonials"
            itemLabel="testimonial"
            controlsClassName={styles.controls}
          >
            <div className={`${carouselStyles.customTrack} ${styles.track}`}>
              {items.map((item, index) => (
                <div className={carouselStyles.customSlide} key={index}>
                  <figure
                    className={styles.card}
                    style={{
                      background: value.background,
                      border: `${value.borderWidth}px solid ${value.borderColor}`,
                      borderRadius: value.radius,
                      padding: value.padding,
                      alignItems:
                        value.align === "left"
                          ? "flex-start"
                          : value.align === "right"
                            ? "flex-end"
                            : "center",
                    }}
                  >
                    {value.showQuoteMark && (
                      <span className={styles.quoteMark} aria-hidden="true">
                        “
                      </span>
                    )}
                    <figcaption>
                      {safeBackgroundImage(item.logo) && (
                        <img
                          className={styles.logo}
                          src={item.logo}
                          alt={`${item.name || "Partner"} logo`}
                          loading="lazy"
                        />
                      )}
                      {safeBackgroundImage(item.image) && (
                        <img
                          className={styles.avatar}
                          src={item.image}
                          alt=""
                          loading="lazy"
                          style={{
                            width: value.imageSize,
                            height: value.imageSize,
                            borderRadius: value.imageShape === "circle" ? "50%" : 6,
                          }}
                        />
                      )}
                      <strong>{item.name}</strong>
                      {item.role && <small>{item.role}</small>}
                    </figcaption>
                    <blockquote>{item.quote}</blockquote>
                  </figure>
                </div>
              ))}
            </div>
          </CustomCarousel>
        )}
      </div>
    </BlockFrame>
  );
}
const color = (label: string): Fields<{ value: string }>["value"] => ({
  type: "custom",
  label,
  render: ({ value, onChange }) => (
    <label className={styles.color}>
      <input
        type="color"
        aria-label={`${label} picker`}
        value={/^#[a-f\d]{6}$/i.test(value) ? value : "#102b50"}
        onChange={(event) => onChange(event.target.value)}
      />
      <input
        aria-label={label}
        value={value}
        maxLength={32}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  ),
});
export const testimonialComponents: Pick<
  Config<WebsiteProps, WebsiteRoot>["components"],
  "Testimonials"
> = {
  Testimonials: {
    label: "Testimonials",
    fields: {
      name: { type: "text" },
      style: { type: "custom", render: () => <></> },
      anchor: { type: "text", label: "Anchor ID" },
      items: {
        type: "array",
        label: "Testimonials",
        min: 0,
        max: 30,
        getItemSummary: (item) => item.name || "Testimonial",
        defaultItemProps: sampleTestimonials[0],
        arrayFields: {
          name: { type: "text", label: "Name / company" },
          role: { type: "text", label: "Role / company detail" },
          quote: { type: "textarea", label: "Quote" },
          image: { type: "text", label: "Avatar image URL" },
          logo: { type: "text", label: "Company logo URL" },
        },
      },
      settings: {
        type: "object",
        label: "Carousel",
        objectFields: {
          visible: { type: "number", label: "Desktop testimonials", min: 1, max: 3 },
          mobileVisible: { type: "number", label: "Phone testimonials", min: 1, max: 2 },
          gap: { type: "number", label: "Gap", min: 0, max: 80 },
          arrows: {
            type: "radio",
            options: [
              { label: "Show arrows", value: true },
              { label: "Hide", value: false },
            ],
          },
          dots: {
            type: "radio",
            options: [
              { label: "Show dots", value: true },
              { label: "Hide", value: false },
            ],
          },
          autoplay: {
            type: "radio",
            options: [
              { label: "Autoplay on", value: true },
              { label: "Off", value: false },
            ],
          },
          interval: { type: "number", label: "Autoplay interval (ms)", min: 1000, max: 60000 },
          transition: { type: "number", label: "Transition (ms)", min: 0, max: 2000 },
          loop: {
            type: "radio",
            options: [
              { label: "Loop", value: true },
              { label: "Stop at end", value: false },
            ],
          },
        },
      },
      theme: {
        type: "object",
        label: "Testimonial appearance",
        objectFields: {
          variant: {
            type: "select",
            label: "Variant",
            options: [
              { label: "Centred quote", value: "centered" },
              { label: "Cards", value: "cards" },
            ],
          },
          align: {
            type: "select",
            label: "Alignment",
            options: ["left", "center", "right"].map((value) => ({ label: value, value })),
          },
          background: color("Card background"),
          borderColor: color("Card border"),
          borderWidth: { type: "number", label: "Border width", min: 0, max: 6 },
          radius: { type: "number", label: "Corners", min: 0, max: 80 },
          padding: { type: "number", label: "Card padding", min: 0, max: 80 },
          quoteColor: color("Quote colour"),
          quoteSize: { type: "number", label: "Quote font size", min: 12, max: 48 },
          authorColor: color("Author colour"),
          authorSize: { type: "number", label: "Author font size", min: 10, max: 30 },
          roleColor: color("Role colour"),
          roleSize: { type: "number", label: "Role font size", min: 10, max: 24 },
          imageSize: { type: "number", label: "Avatar size", min: 24, max: 120 },
          imageShape: {
            type: "select",
            label: "Avatar shape",
            options: [
              { label: "Circle", value: "circle" },
              { label: "Square", value: "square" },
            ],
          },
          showQuoteMark: {
            type: "radio",
            label: "Decorative quotation mark",
            options: [
              { label: "Show", value: true },
              { label: "Hide", value: false },
            ],
          },
        },
      },
    },
    renderFields: ({ fields }) => (
      <>
        {Object.entries(fields)
          .filter(([key]) => !["name", "style"].includes(key))
          .map(([key, node]) => (
            <div key={key}>{node}</div>
          ))}
      </>
    ),
    defaultProps: {
      name: "Testimonials",
      style: websiteStyle("Testimonials"),
      items: structuredClone(sampleTestimonials),
      settings: { ...defaultCarousel, visible: 1, dots: true },
      theme: { ...defaultTestimonialTheme },
    },
    render: (props) => <TestimonialsWidget {...props} />,
  },
};
