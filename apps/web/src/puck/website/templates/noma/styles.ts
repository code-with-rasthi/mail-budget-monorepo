export const pageCss = `
:scope { padding-top: 0; --fluid-text-reference-width: 1440; }
.noma-header-place { width: 100%; padding-inline: clamp(16px, 2.78cqw, 40px) !important; }
.noma-header { margin-inline: auto; }
.noma-header > [data-direction] { min-height: 52px; }
.noma-hero::before, .noma-benefit::before, .noma-process::before, .noma-footer::before {
  content: ""; position: absolute; inset: 0; pointer-events: none;
}
.noma-hero::before { background: linear-gradient(180deg, transparent 19%, #191e1540 52%, #151a12b8 100%); }
.noma-benefit::before { background: linear-gradient(180deg, transparent 44%, #151a12dc); }
.noma-process::before {
  background: linear-gradient(90deg, #12181070, transparent 45%), linear-gradient(0deg, #0d0b0999, transparent 47%);
}
.noma-footer::before { background: linear-gradient(180deg, #fcfcf7 0%, #f3f3ed 29%, #f3f3edc9 40%, transparent 66%); }
.noma-hero > [data-direction], .noma-benefit > [data-direction],
.noma-process > [data-direction], .noma-footer > [data-direction] { position: relative; }
.noma-footer-compact .noma-footer-signup { display: none !important; }
.noma-footer-compact .noma-footer { min-height: 528px !important; padding-block: 39px !important; }
.noma-footer-compact .noma-footer::before { background: linear-gradient(#fcfcf7, transparent 70%); }
.noma-signup input { min-width: 0; }
.noma-hero .noma-signup form {
  min-height: 60px;
  padding-inline: 7px;
  background: color-mix(in srgb, var(--subscribe-background, #f9f9ef) 30%, transparent);
  backdrop-filter: blur(8px);
  box-shadow: inset 0 0 0 1px #ffffff38;
}
.noma-hero .noma-signup button { padding-inline: clamp(20px, 2.2cqw, 32px); }
.noma-topic-active a { display: inline-flex; align-items: center; gap: 16px; }
.noma-topic-active a::before { content: ""; width: 60px; height: 4px; border-radius: 4px; background: currentColor; }
.noma-archive-posts [data-editorial-archive] > div:first-child { min-height: 48px; margin-bottom: 67px; }
.noma-archive-posts [data-editorial-archive] > div:first-child > div { gap: 14px; }
.noma-archive-posts [role="group"] button { border-radius: 100px; padding: 8px 18px; background: transparent; color: #262620; }
.noma-archive-posts [role="group"] button[aria-pressed="true"] { background: #f4f054; color: #20201c; }
.noma-archive-posts [role="search"] { border-radius: 100px; }
.noma-archive-posts [data-editorial-archive][data-grid-archive] article img {
  width: 100%; aspect-ratio: 432 / 373; max-height: none; object-fit: cover;
}
.noma-archive-posts [data-grid-archive] article h3 {
  font-size: clamp(20px, 2cqw, 30px); line-height: 1.14; font-weight: 400; margin-top: 0;
}
.noma-archive-posts [data-grid-archive] article > a > div { padding-block: 20px 0; }
.noma-archive-posts [data-grid-archive] article > a > div > span { display: none; }
.noma-archive-posts [data-grid-archive] article p { margin-top: 8px; }
.noma-archive-posts [data-grid-archive] > div:last-child button {
  border-color: #b2b3a8; color: #20201c; background: transparent;
}
.noma-archive-posts [data-grid-archive] > div:last-child:not(:has(> button)) { margin-top: 0; }
.noma-featured-posts article[data-variant="lead"] img { aspect-ratio: 686 / 640; }
.noma-featured-posts article[data-variant="lead"] h3 { font-size: clamp(26px, 3cqw, 48px); font-weight: 400; }
.noma-featured-posts article[data-variant="compact"] img { aspect-ratio: 302 / 195; }
.noma-featured-posts article[data-variant="compact"] h3 { font-size: clamp(18px, 1.9cqw, 29px); font-weight: 400; }
.noma-latest-heading > [data-custom-columns-mobile] { align-items: end; }
.noma-latest-posts [data-layout="list"] { counter-reset: story; gap: 0; }
.noma-latest-posts article { counter-increment: story; border-top: 1px solid #d7d7ce; padding-block: clamp(18px, 2.5cqw, 35px); }
.noma-latest-posts article[data-variant="compact"] > a {
  grid-template-columns: minmax(28px, 6%) minmax(0, 1fr) min(27%, 367px); align-items: start; gap: clamp(10px, 2.4cqw, 34px);
}
.noma-latest-posts article > a::before { content: counter(story, decimal-leading-zero); font-size: clamp(19px, 2.8cqw, 42px); }
.noma-latest-posts article > a > img { grid-column: 3; grid-row: 1; aspect-ratio: 367 / 210; }
.noma-latest-posts article > a > div { grid-column: 2; grid-row: 1; }
.noma-latest-posts article[data-variant="compact"] h3 { font-size: clamp(21px, 2.8cqw, 40px); font-weight: 400; }
.noma-article-cover img { width: 100%; aspect-ratio: 1.9; object-fit: cover; }
.noma-form textarea { min-height: 208px; }
.noma-advertise-row > [data-custom-columns-mobile] { align-items: end; }
.noma-advertise-row h2, .noma-process :is(h2, p) { font-weight: 300; }
.noma-engaged-reader img { object-position: center 5%; }
.noma-engaged-conversation img { object-position: center top; }
.noma-process[data-background-image] > span:first-child { transform: scaleX(-1); }
@container (min-width: 1025px) {
  .noma-archive-posts [data-grid-archive] > div:has(> [data-columns]) { row-gap: 40px; }
  .noma-archive-posts [data-grid-archive] article { min-height: calc((100cqw - 144px) * .2878 + 152px); }
  .noma-engaged-reader img { transform: scale(1.028); transform-origin: center top; }
  .noma-engaged-conversation img { transform: scale(1.043); transform-origin: center top; }
}
@container (min-width: 1280px) {
  .noma-hero[data-website-anchor="home-hero"] > span:first-child {
    background-size: 103% auto; background-position: center 65%;
  }
  .noma-hero[data-website-anchor="advertise-hero"] > span:first-child {
    background-size: 101.6% auto; background-position: center 31%;
  }
  .noma-hero[data-website-anchor="contact-hero"] > span:first-child {
    background-size: 103% auto; background-position: center 66%;
  }
  .noma-process[data-background-image] > span:first-child {
    background-size: max(100%, 1572px) auto;
    background-position-y: calc(100% + max(0px, (100cqw - 1572px) * .36));
  }
  .noma-process::after {
    content: ""; position: absolute; inset: 0; pointer-events: none;
    backdrop-filter: blur(7.5px); mask-image: linear-gradient(90deg, #000, transparent 42%, transparent 58%, #000);
  }
  .noma-process > [data-direction] { z-index: 1; }
}
@container (max-width: 1040px) {
  .noma-header > [data-direction] { gap: 10px; }
}
@container (max-width: 680px) {
  .noma-header-place { top: 20px !important; }
  .noma-topic-active a { gap: 8px; font-size: 28px; }
  .noma-topic-active a::before { width: 24px; height: 2px; }
  .noma-archive-posts [data-editorial-archive] > div:first-child { margin-bottom: 30px; }
  .noma-featured-posts article[data-variant="lead"] img { aspect-ratio: 1.26; }
  .noma-latest-posts article[data-variant="compact"] > a { grid-template-columns: 26px minmax(0, 1fr) min(24%, 92px); }
  .noma-latest-posts article[data-variant="compact"] h3 { margin-top: 3px; }
  .noma-footer-compact .noma-footer { min-height: 0 !important; padding-block: 24px !important; }
}
`;
