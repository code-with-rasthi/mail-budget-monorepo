"use client";

/* eslint-disable @next/next/no-img-element */
import type { Config } from "@puckeditor/core";
import { useRef, useState, type CSSProperties } from "react";
import { InspectorFields } from "@/components/editor/responsive-inspector";
import { safeBackgroundImage } from "./background";
import { templateWebImage } from "../../lib/template-images";
import { useWebsiteEnvironment } from "./environment";
import { websiteStyle, type TeamMember, type WebsiteProps, type WebsiteRoot } from "./model";
import { carouselIndex, carouselStartIndex } from "./queries";
import { BlockFrame } from "./widgets";
import carousel from "./website-blocks.module.css";
import styles from "./team-carousel.module.css";

function TeamSlider({ items, start }: { items: TeamMember[]; start: number }) {
  const { editing } = useWebsiteEnvironment();
  const [position, setPosition] = useState(start);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const count = items.length;
  const current = carouselIndex(position, 0, count, true);
  const move = (direction: number) => {
    if (!editing && count > 1) setPosition((previous) => previous + direction);
  };
  // Keep one extra portrait beyond each edge so a wrap enters like any other slide.
  const offsets = count === 1 ? [0] : [-3, -2, -1, 0, 1, 2, 3];

  return (
    <div
      className={styles.team}
      role="region"
      aria-roledescription="carousel"
      aria-label="Team carousel"
      tabIndex={editing || count === 1 ? -1 : 0}
      onKeyDown={(event) => {
        if (editing || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
        event.preventDefault();
        move(event.key === "ArrowLeft" ? -1 : 1);
      }}
    >
      <div className={`${carousel.carouselControls} ${styles.controls}`} data-placement="top-right">
        <button
          type="button"
          aria-label="Previous team member"
          disabled={editing || count < 2}
          onClick={() => move(-1)}
        >
          ⟵
        </button>
        <button
          type="button"
          aria-label="Next team member"
          disabled={editing || count < 2}
          onClick={() => move(1)}
        >
          ⟶
        </button>
      </div>
      <div
        className={styles.track}
        style={{ "--visible-members": Math.min(count, 5) } as CSSProperties}
        onTouchStart={({ touches }) => {
          touch.current =
            touches.length === 1 ? { x: touches[0].clientX, y: touches[0].clientY } : null;
        }}
        onTouchCancel={() => {
          touch.current = null;
        }}
        onTouchEnd={({ changedTouches }) => {
          const start = touch.current;
          touch.current = null;
          if (!start) return;
          const dx = changedTouches[0].clientX - start.x;
          const dy = changedTouches[0].clientY - start.y;
          if (Math.abs(dx) >= 32 && Math.abs(dx) > Math.abs(dy)) move(dx < 0 ? 1 : -1);
        }}
      >
        {offsets.map((offset) => {
          const slot = position + offset;
          const member = items[carouselIndex(slot, 0, count, true)];
          return (
            <figure
              key={slot}
              className={styles.member}
              style={{ "--offset": offset } as CSSProperties}
              data-carousel-active={offset === 0 ? "" : undefined}
              aria-hidden={offset !== 0}
            >
              <img loading="lazy" src={templateWebImage(safeBackgroundImage(member.image) || "/editor/landscape.svg")} alt="" />
              <figcaption>
                <strong>{member.name}</strong>
                {member.role && <span>{member.role}</span>}
              </figcaption>
            </figure>
          );
        })}
      </div>
      <span className={carousel.srOnly} aria-live="polite" aria-atomic="true">
        {items[current].name}, {current + 1} of {count}
      </span>
    </div>
  );
}

export const teamCarousel: Config<WebsiteProps, WebsiteRoot>["components"]["TeamCarousel"] = {
  label: "Team carousel",
  fields: {
    name: { type: "text", label: "Widget name" },
    style: { type: "custom", render: () => <></> },
    anchor: { type: "text", label: "Anchor ID" },
    items: {
      type: "array",
      label: "Team members",
      max: 30,
      getItemSummary: (member) => member.name || "Team member",
      defaultItemProps: { name: "Team member", role: "", image: "/editor/landscape.svg" },
      arrayFields: {
        name: { type: "text", label: "Name" },
        role: { type: "text", label: "Role" },
        image: { type: "text", label: "Portrait URL" },
      },
    },
    startingMember: { type: "number", label: "Starting member", min: 1, max: 30 },
  },
  defaultProps: {
    name: "Team carousel",
    style: websiteStyle("TeamCarousel"),
    items: [{ name: "Team member", role: "", image: "/editor/landscape.svg" }],
    startingMember: 1,
  },
  renderFields: ({ fields }) => <InspectorFields fields={fields} />,
  render: ({ items, startingMember, ...props }) => (
    <BlockFrame {...props}>
      {items.length ? (
        <TeamSlider
          key={`${startingMember}-${items.length}`}
          items={items}
          start={carouselStartIndex(startingMember, items.length)}
        />
      ) : props.puck.isEditing ? (
        <p>Add a team member in Content.</p>
      ) : null}
    </BlockFrame>
  ),
};
