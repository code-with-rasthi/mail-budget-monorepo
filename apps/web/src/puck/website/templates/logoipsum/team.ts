import { defaultCarousel, defaultQuery } from "../../model.ts";
import { logoipsumAssets } from "./assets.ts";
import { block, container, heading, section, text } from "./blocks.ts";

export const logoipsumTeamMembers = [
  ["Noah Reed", "Contributing Writer", logoipsumAssets.teamNoahReed],
  ["James Miller", "Senior Editorial Writer", logoipsumAssets.teamJamesMiller],
  ["Olivia Bennett", "Editor-in-Chief", logoipsumAssets.teamOliviaBennett],
  ["Sophia Carter", "Creative Director", logoipsumAssets.teamSophiaCarter],
  ["Emma Brooks", "Community Editor", logoipsumAssets.teamEmmaBrooks],
] as const;

export const logoipsumTeam = section(
  "logoipsum-about-team",
  "Meet Our Team",
  [
    text("logoipsum-team-label", "✱  Meet Our Team", { color: "#742D2C", fontSize: 14, weight: "Medium" }),
    heading("logoipsum-team-title", "Different minds. A shared curiosity.", {
      color: "#061B29",
      fontSize: 43,
      letterSpacing: -1.8,
      responsive: { tablet: { fontSize: 36 }, mobile: { fontSize: 31, letterSpacing: -1 } },
    }),
    text(
      "logoipsum-team-intro",
      "Meet the people behind the words, ideas, and perspectives that make our publication what it is.",
      { color: "#33383A", fontSize: 14 },
    ),
  ],
  {
    align: "center",
    maxWidth: 1440,
    paddingBottom: 12,
    paddingLeft: 48,
    paddingRight: 48,
    gap: 12,
    responsive: {
      tablet: { paddingLeft: 32, paddingRight: 32 },
      mobile: { paddingLeft: 22, paddingRight: 22 },
    },
  },
  "team",
);

export const logoipsumTeamPortraits = section(
  "logoipsum-team-portraits",
  "Team portraits",
  [
    block("Carousel", "logoipsum-team-carousel", "Team carousel", {}, {
      source: "custom",
      query: defaultQuery,
      videos: [],
      settings: {
        ...defaultCarousel,
        layout: "center",
        infinite: true,
        startingSlide: 3,
        slidesToMove: 1,
        slideAlignment: "bottom",
        arrowPlacement: "top-right",
        gap: 18,
      },
      content: logoipsumTeamMembers.map(([name, role, portrait], index) => {
        const id = `logoipsum-team-member-${index + 1}`;
        return container(id, `${name} card`, [
          block(
            "Image",
            `${id}-portrait`,
            `${name} portrait`,
            { fit: "Cover", radius: 6, alt: name },
            { src: portrait },
          ),
          container(`${id}-details`, "Name and role", [
            heading(`${id}-name`, name, {
              align: "center", color: "#061B29", fontSize: 18, letterSpacing: -0.4, weight: "Medium",
            }, "h3"),
            text(`${id}-role`, role, { align: "center", color: "#526174", fontSize: 13 }),
          ], { gap: 5, minHeight: 70 }),
        ], { gap: 14 });
      }),
    }),
  ],
  {
    paddingBottom: 64,
    responsive: { tablet: { paddingBottom: 56 }, mobile: { paddingBottom: 40 } },
  },
);
