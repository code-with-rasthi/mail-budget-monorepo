import { logoipsumAssets } from "./assets.ts";
import { block, container, heading, section, text } from "./blocks.ts";

const paragraph = { color: "#33383A", fontSize: 16, lineHeight: 1.35 };

export const logoipsumCuriosity = section(
  "logoipsum-curiosity",
  "Because curiosity deserves better",
  [
    container(
      "logoipsum-curiosity-content",
      "About the newsletter content",
      [
        container(
          "logoipsum-curiosity-heading",
          "About the newsletter heading",
          [
            text("logoipsum-curiosity-kicker", "✱  About the Newsletter", {
              color: "#742D2C",
              fontSize: 15,
              weight: "Medium",
            }),
            heading("logoipsum-curiosity-title", "Because curiosity deserves better.", {
              fontSize: 44,
              fluidText: true,
              minFontSize: 35,
              lineHeight: 1.06,
              letterSpacing: -2,
              color: "#061B29",
              responsive: {
                tablet: { fontSize: 37, fluidText: false },
                mobile: { fontSize: 32, letterSpacing: -1 },
              },
            }),
          ],
          {
            // Stays inside the first of the three columns below, beside the photo.
            widthMode: "Hug",
            position: "absolute",
            top: "0px",
            left: "0px",
            right: "69%",
            zIndex: 1,
            gap: 16,
            responsive: { tablet: { position: "relative", widthMode: "Fill" } },
          },
        ),
        container(
          "logoipsum-curiosity-columns",
          "About the newsletter columns",
          [
            container(
              "logoipsum-curiosity-intro",
              "Introduction and About link",
              [
                text(
                  "logoipsum-curiosity-intro-copy",
                  "We believe great content has the power to change the way we think, learn, and experience the world. That’s why we bring together thoughtful stories, fresh perspectives, and valuable insights that go beyond the everyday headlines.",
                  { ...paragraph, maxWidth: 390 },
                ),
                block(
                  "Button",
                  "logoipsum-curiosity-about-link",
                  "More About Us",
                  {
                    widthMode: "Fixed",
                    width: 184,
                    align: "center",
                    marginLeft: 0,
                    paddingTop: 13,
                    paddingBottom: 13,
                    radius: 4,
                    fontSize: 14,
                    weight: "Medium",
                    background: "#742D2C",
                    color: "#FFFFFF",
                    label: "More About Us",
                    url: "/about",
                  },
                  { pageId: "about", icon: "none" },
                ),
              ],
              {
                gap: 24,
                paddingTop: 156,
                verticalAlign: "bottom",
                responsive: { tablet: { paddingTop: 0, verticalAlign: "middle" } },
              },
            ),
            block(
              "Image",
              "logoipsum-curiosity-portrait",
              "Reader with phone",
              { fit: "Cover", radius: 6, alt: "A reader looking at his phone outdoors" },
              { src: logoipsumAssets.readerWithPhone },
            ),
            container(
              "logoipsum-curiosity-purpose",
              "Our purpose and city image",
              [
                text(
                  "logoipsum-curiosity-purpose-copy",
                  "Our purpose is to make meaningful information more accessible, inspire new ways of thinking, and encourage a lifelong habit of discovery.",
                  paragraph,
                ),
                block(
                  "Image",
                  "logoipsum-curiosity-city",
                  "Glass office towers",
                  { fit: "Cover", radius: 6, alt: "Glass office towers seen from street level" },
                  { src: logoipsumAssets.glassOfficeTowers },
                ),
              ],
              {
                verticalAlign: "bottom",
                gap: 30,
                responsive: {
                  tablet: { columnSpan: 2, direction: "Horizontal", gap: 24 },
                  mobile: { columnSpan: 1, direction: "Vertical", gap: 16 },
                },
              },
            ),
          ],
          {
            direction: "Grid",
            columns: 3,
            columnsTablet: 2,
            columnsMobile: 1,
            gap: 30,
            responsive: { tablet: { gap: 24 }, mobile: { gap: 28 } },
          },
        ),
      ],
      { gap: 28 },
    ),
  ],
  {
    align: "center",
    maxWidth: 1440,
    paddingTop: 112,
    paddingBottom: 112,
    paddingLeft: 48,
    paddingRight: 48,
    responsive: {
      tablet: { paddingTop: 72, paddingBottom: 72, paddingLeft: 32, paddingRight: 32 },
      mobile: { paddingTop: 52, paddingBottom: 52, paddingLeft: 22, paddingRight: 22 },
    },
  },
);
