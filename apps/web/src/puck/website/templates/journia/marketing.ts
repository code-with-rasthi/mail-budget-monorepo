import { defaultFormTheme, type FormField } from "../../builder-model.ts";
import { journiaAssets as a } from "./assets.ts";
import { block, button, cards, dark, grid, group, heading, ink, intro, muted, page, photo, sand, section, sectionHeading, text } from "./blocks.ts";

export const about = page("about", "About", "/about", [
  intro(
    "about-hero",
    "Stories worth\nslowing down for.",
    "An independent home for curiosity, creativity, and a different way of seeing.",
    [],
    {
      minHeight: 530,
      paddingTop: 108,
      paddingBottom: 210,
      responsive: {
        tablet: { minHeight: 400, paddingTop: 72, paddingBottom: 152 },
        mobile: { minHeight: 300, paddingTop: 52, paddingBottom: 86 },
      },
    },
  ),
  section(
    "wide-photo",
    "A path through the hills",
    [
      photo(
        "vineyard",
        a.vineyard,
        "A path through green vineyards on a misty hillside",
        560,
        { responsive: { tablet: { height: 360 }, mobile: { height: 220 } } },
        "eager",
      ),
    ],
    {
      paddingTop: 0,
      paddingBottom: 0,
      marginTop: -140,
      zIndex: 1,
      responsive: {
        tablet: { paddingTop: 0, paddingBottom: 0, marginTop: -96 },
        mobile: { paddingTop: 0, paddingBottom: 0, marginTop: -44 },
      },
    },
  ),
  section("our-story", "Our story", [
    group(
      "story-columns",
      "How Journia began",
      [
        text("our-story-label", "Our story"),
        group(
          "our-story-copy",
          "Our story copy",
          [
            heading(
              "our-story-heading",
              "We started Journia because the internet got loud. We wanted one place that felt like a good walk with a friend.",
              { fontSize: 38 },
            ),
            text(
              "our-story-description",
              "Today we are a team of four. We read, we listen, and we follow our curiosity. Then we send you something worth making time for.",
            ),
          ],
          { columnSpan: 2, responsive: { tablet: { columnSpan: 2 }, mobile: { columnSpan: 1 } } },
        ),
      ],
      { ...grid(3), responsive: { mobile: { gap: 12 } } },
    ),
    group(
      "story-photos",
      "A place for words",
      [
        photo(
          "printing-press",
          a.printingPress,
          "An old printing press",
          480,
          {
            columnSpan: 2,
            responsive: { tablet: { columnSpan: 2, height: 305 }, mobile: { columnSpan: 1, height: 220 } },
          },
        ),
        photo("writer", a.cafe, "Writing at a cafe table", 480, {
          responsive: { tablet: { height: 305 }, mobile: { height: 220 } },
        }),
      ],
      grid(3),
    ),
  ], { paddingTop: 105, gap: 72 }),
  section("our-values", "What we stand for", [
    sectionHeading(
      "values-heading",
      "What we stand for",
      "Three promises we make to every reader.",
    ),
    cards("values", [
      ["We go and see", "We visit the place or call the person before we write."],
      ["We keep it simple", "If a sentence needs reading twice, we write it again."],
      ["We stay independent", "Our partners never choose what we write."],
    ]),
  ]),
  section(
    "team",
    "The people behind it",
    [
      group(
        "team-columns",
        "Our team",
        [
          group("team-intro", "The team", [
            heading("team-heading", "The people\nbehind it", { color: "#FFFFFF" }),
            text("team-description", "Four people, one shared inbox.", { color: "#D7E1E7" }),
          ]),
          group(
            "people",
            "People",
            [
              ["The Editor", "Words", "Reads every issue out loud before it goes out."],
              ["The Traveler", "Places", "Takes the slow train and writes on the way."],
              ["The Designer", "Pictures", "Chooses the photos and keeps the pages clear."],
              ["The Researcher", "Facts", "Checks the numbers, then checks them again."],
            ].map(([name, role, detail], i) =>
              group(
                "person-" + i,
                name,
                [
                  photo("person-photo-" + i, [a.editor, a.traveler, a.designer, a.researcher][i], name, 120, {
                    widthMode: "Fixed",
                    width: 120,
                  }),
                  group(
                    "person-copy-" + i,
                    name + " biography",
                    [
                      text("person-role-" + i, role, { color: "#C5D1D8", fontSize: 13 }),
                      heading("person-name-" + i, name, { color: "#FFFFFF", fontSize: 26 }, "h3"),
                      text("person-detail-" + i, detail, { color: "#C5D1D8" }),
                    ],
                    { gap: 8 },
                  ),
                ],
                {
                  direction: "Horizontal",
                  alignItems: "center",
                  gap: 26,
                  borderBottomWidth: 1,
                  borderColor: "#4A606E",
                  paddingBottom: 24,
                },
              ),
            ),
          ),
        ],
        grid(),
      ),
    ],
    dark,
  ),
  section("idea-to-inbox", "From idea to inbox", [
    heading("workflow-heading", "From idea to inbox"),
    cards("workflow", [
      ["We listen", "Monday · We start with a question."],
      ["We choose", "Tuesday · We follow the most interesting thread."],
      ["We write", "Wednesday · We check the details and make it clear."],
      ["It is yours", "Thursday · A thoughtful read, in your inbox."],
    ]),
  ]),
]);
const fields: FormField[] = [
  ["name", "Name", "Your name", "text"],
  ["email", "Email", "you@example.com", "email"],
  ["company", "Company", "Your company", "text"],
  ["budget", "Budget", "Campaign budget", "text"],
  ["message", "Your message", "Tell us a little about your plans", "textarea"],
].map(([id, label, placeholder, type]) => ({
  id,
  label,
  placeholder,
  type: type as FormField["type"],
  width: type === "textarea" ? "full" : "half",
  required: id === "name" || id === "email" || id === "message",
  options: [],
}));
const inquiry = (id: string, label: string) =>
  block(
    "Form",
    id,
    label,
    {},
    {
      fields,
      layout: "two-column",
      submitLabel: "Send your inquiry",
      theme: {
        ...defaultFormTheme,
        labelColor: ink,
        fieldColor: ink,
        focusColor: ink,
        fieldBackground: "#FFFFFF",
        borderColor: "#E5E4DD",
        buttonBackground: ink,
        buttonColor: "#FFFFFF",
        buttonWidth: "full",
        buttonRadius: 99,
        radius: 99,
      },
    },
  );

const adPlacements = [
  {
    name: "The opening",
    detail: "The first thing readers see that day.",
    features: ["Photo, headline and short text", "Only one partner per issue"],
    linesBefore: [],
    linesAfter: [260, 190, 260, 140],
    adHeight: 112,
  },
  {
    name: "The pause",
    detail: "A calm break between two stories.",
    features: ["Photo and three lines of text", "Good for telling a small story"],
    linesBefore: [260, 190, 140],
    linesAfter: [260, 170],
    adHeight: 80,
  },
  {
    name: "The last line",
    detail: "One sentence that people remember.",
    features: ["Short text and one link", "The easiest way to try it out"],
    linesBefore: [260, 190, 260, 160, 260],
    linesAfter: [260, 120],
    adHeight: 34,
  },
];

const placementLine = (id: string, width: number, color = "#E4E2DB") =>
  group(id, "Decorative text line", [], {
    align: "left",
    widthMode: "Fixed",
    width,
    heightMode: "Fixed",
    height: 8,
    background: color,
    radius: 99,
    clip: true,
    responsive: {
      tablet: { width: Math.round(width * 0.65), height: 6 },
      mobile: { width: Math.round(width * 0.85), height: 7 },
    },
  });

const placementCard = ({ name, detail, features, linesBefore, linesAfter, adHeight }: typeof adPlacements[number], i: number) =>
  group("spot-" + i, name, [
    group("spot-preview-" + i, "Placement preview", [
      group("spot-paper-" + i, "Newsletter mockup", [
        placementLine("spot-masthead-" + i, 70, "#B7C1C9"),
        ...linesBefore.map((width, n) => placementLine(`spot-before-${i}-${n}`, width)),
        text("spot-ad-" + i, "Your ad", {
          background: "#243644",
          color: "#FFFFFF",
          align: "center",
          verticalAlign: "middle",
          fontSize: adHeight === 34 ? 12 : 18,
          heightMode: "Fixed",
          height: adHeight,
          radius: 8,
          responsive: {
            tablet: { height: Math.round(adHeight * 0.72), fontSize: adHeight === 34 ? 11 : 14 },
            mobile: { height: Math.round(adHeight * 0.85) },
          },
        }),
        ...linesAfter.map((width, n) => placementLine(`spot-after-${i}-${n}`, width)),
      ], {
        background: "#FFFFFF",
        radius: 10,
        padding: 6.75,
        paddingUnit: "%",
        minHeight: 300,
        gap: 14,
        responsive: {
          tablet: { minHeight: 220, gap: 10 },
          mobile: { minHeight: 260, gap: 12 },
        },
      }),
    ], {
      background: "#F5F1E8",
      radius: 12,
      paddingUnit: "%",
      paddingTop: 7,
      paddingLeft: 14,
      paddingRight: 14,
      heightMode: "Fixed",
      height: 300,
      clip: true,
      responsive: { tablet: { height: 220 }, mobile: { height: 260 } },
    }),
    group("spot-copy-" + i, "Placement details", [
      group("spot-intro-" + i, "Placement introduction", [
        heading("spot-name-" + i, name, { fontSize: 26, minFontSize: 22, letterSpacing: -0.6 }, "h3"),
        text("spot-detail-" + i, detail),
      ], { gap: 8 }),
      block(
        "RichText",
        "spot-features-" + i,
        "Placement features",
        { cssClass: "journia-spot-checklist", fontSize: 16, color: muted, lineHeight: 1.55 },
        {
          html: "<ul>" + features.map((feature) => "<li>" + feature + "</li>").join("") + "</ul>",
          accentColor: "#315A7C",
        },
      ),
      button("spot-contact-" + i, "Ask for a price", "#inquiry", undefined, { paddingTop: 12, paddingBottom: 12 }),
    ], { gap: 24 }),
  ], { gap: 30, responsive: { mobile: { gap: 20 } } });

export const advertise = page(
  "advertise",
  "Advertise",
  "/advertise",
  [
    intro(
      "advertise-hero",
      "Be part of a\ngood morning read.",
      "Join the brands our readers discover alongside stories they love.",
    [group("advertise-actions", "Advertising information", [
      button("advertise-contact", "Work with us", "#inquiry", undefined, { background: "#FFFFFF", borderColor: "#FFFFFF" }),
      button("advertise-spots", "See the spots", "#ad-spots", undefined, { color: "#FFFFFF" }),
    ], { direction: "Horizontal", widthMode: "Hug", gap: 12 })],
    ),
    section("readers", "Our readers", [
      group(
        "reader-columns",
        "People who read to the last line",
        [
          photo(
            "reader-photo",
            a.reader,
            "A reader relaxing with a magazine",
            510,
            {},
            "eager",
          ),
          group("reader-copy", "Our readership", [
            heading("reader-heading", "People who read\nto the last line"),
            text("reader-intro", "They open Journia with a coffee, not between meetings."),
            cards("reader-traits-a", [
              ["Curious", "They love new places and ideas."],
              ["Thoughtful", "They buy less, but choose better."],
            ]),
            cards("reader-traits-b", [
              ["Loyal", "They come back every week."],
              ["Close", "They write to us, and we write back."],
            ]),
          ]),
        ],
        grid(),
      ),
    ]),
    section("ad-spots", "Choose your spot", [
      sectionHeading(
        "spots-heading",
        "Choose your spot",
        "Three simple places. Every ad is clearly marked.",
      ),
      group("spots", "Advertising placements", adPlacements.map(placementCard), {
        ...grid(3),
        maxWidth: 1280,
        align: "center",
        responsive: { mobile: { gap: 36 } },
      }),
    ], { maxWidth: 0, background: "#FFFFFF", paddingTop: 64, paddingBottom: 54, gap: 58 }),
    section(
      "ad-process",
      "Three steps, no long calls",
      [
        block(
          "Columns",
          "process-columns",
          "How advertising works",
          {
            ...grid(),
            maxWidth: 1280,
            align: "center",
            gap: 40,
            responsive: { tablet: { gap: 28 }, mobile: { gap: 32 } },
          },
          {
            columnLayout: { desktop: [40.5, 59.5], tablet: [40.5, 59.5], mobile: [100] },
            content: [
              group("process-intro", "Advertising process introduction", [
                heading("process-title", "Three steps,\nno long calls", { color: "#FFFFFF" }),
                text("process-intro-detail", "From first email to first ad in about a week.", { color: "#CCD8DF" }),
              ]),
              group(
                "process-steps",
                "Partnership steps",
                [
                  ["Tell us about you", "What do you make, and who should hear about it?"],
                  ["Pick a date", "We send you the free days and one clear price."],
                  ["Say yes to the final version", "We help with the words. Nothing goes out until you are happy."],
                ].map(([name, detail], i, steps) => {
                  const hasDivider = i < steps.length - 1;
                  return group(
                    "process-step-" + i,
                    name,
                    [
                      text("process-number-" + i, String(i + 1), {
                        fontSize: 44,
                        weight: "Medium",
                        color: "#C2D1DB",
                        lineHeight: 1,
                        widthMode: "Fixed",
                        width: 64,
                        responsive: { tablet: { width: 44 }, mobile: { width: 30, fontSize: 32 } },
                      }),
                      group("process-copy-" + i, name, [
                        heading(
                          "process-name-" + i,
                          name,
                          { fontSize: 26, minFontSize: 22, letterSpacing: -0.5, color: "#FFFFFF" },
                          "h3",
                        ),
                        text("process-description-" + i, detail, { color: "#CCD8DF" }),
                      ], { gap: 8 }),
                    ],
                    {
                      direction: "Horizontal",
                      alignItems: "start",
                      gap: 24,
                      borderBottomWidth: hasDivider ? 1 : 0,
                      borderColor: "#3A4A56",
                      paddingBottom: hasDivider ? 32 : 0,
                      responsive: {
                        tablet: { gap: 18 },
                        mobile: {
                          direction: "Horizontal",
                          gap: 14,
                          paddingBottom: hasDivider ? 22 : 0,
                        },
                      },
                    },
                  );
                }),
                { gap: 40, responsive: { tablet: { gap: 32 }, mobile: { gap: 22 } } },
              ),
            ],
          },
        ),
      ],
      {
        maxWidth: 0,
        paddingTop: 100,
        paddingBottom: 100,
        background: "#243644",
        cssClass: "journia-ad-process",
      },
    ),
    section("questions", "Good questions", [
      sectionHeading("questions-heading", "Good questions", "A few things you might want to know."),
      cards("answers", [
        ["Can I try it once?", "Yes. Start with one placement and see how it feels."],
        [
          "Do you help with the ad?",
          "We will help you make the message clear and keep it true to your brand.",
        ],
      ]),
    ]),
    section("inquiry", "Let’s plan your first ad", [
      group(
        "inquiry-card",
        "Campaign inquiry",
        [
          sectionHeading(
            "inquiry-heading",
            "Let’s plan your first ad",
            "Tell us a little about you. We will take it from there.",
          ),
          inquiry("advertising-form", "Advertising inquiry"),
        ],
        { background: sand, maxWidth: 860, align: "center", padding: 45, radius: 12 },
      ),
    ]),
  ],
  false,
  `.journia-ad-process { background-image: radial-gradient(ellipse 48% 110% at bottom left, #325570, transparent); }
.journia-spot-checklist ul { margin: 0; padding-inline-start: 1.8em; }
.journia-spot-checklist li::marker { content: "✓  "; color: #315A7C; }
.journia-spot-checklist li + li { margin-top: 6px; }
`,
);
