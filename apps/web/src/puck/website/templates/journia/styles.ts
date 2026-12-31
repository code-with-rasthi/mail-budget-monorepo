export const pageCss = `
:scope { padding-top: 0; }
.journia-header > [data-direction] { justify-content: space-between; }
.journia-nav { flex: 1; }
.journia-nav nav[data-layout=horizontal] > div { justify-content: center; }
.journia-latest-columns > [data-direction] { grid-template-columns: .8fr 1.2fr; }
.journia-latest [data-layout=grid] { grid-template-columns: minmax(0, 1fr); gap: 0; }
.journia-latest article { color: #fff; padding-block: clamp(14px, 1.6cqw, 24px); }
.journia-latest article + article { border-top: 1px solid #ffffff30; }
.journia-latest article:first-child { padding-top: 0; }
.journia-latest article:last-child { padding-bottom: 0; }
.journia-latest article[data-variant] > a { display: grid; grid-template-columns: minmax(0, 1fr) clamp(68px, 8.8cqw, 112px); gap: clamp(14px, 2.5cqw, 32px); align-items: start; }
.journia-latest article > a > img { grid-area: 1 / 2; width: 100%; height: auto; aspect-ratio: 1; object-fit: cover; border-radius: 8px; }
.journia-latest article > a > div { grid-area: 1 / 1; min-width: 0; }
.journia-latest article[data-variant] h3 { color: inherit; font-size: clamp(16px, 1.75cqw, 24px); font-weight: 500; margin: 8px 0 0; }
.journia-latest article[data-variant] p { color: #d7e1e7; margin: 0; }
.journia-latest article[data-variant] p:first-child { font-size: 11px; letter-spacing: normal; text-transform: none; }
.journia-latest article[data-variant] h3 + p { font-size: clamp(13px, 1.2cqw, 16px); margin-top: 8px; }
.journia-latest article > a > div > span[aria-hidden] { display: none; }
.journia-archive { position: relative; }
.journia-archive [role=search] { position: absolute; top: -158px; left: 50%; transform: translateX(-50%); width: min(450px, 100%); max-width: none; background: #fff; border: 0; border-radius: 99px; }
.journia-archive [role=search] input { border: 0; border-radius: 99px; padding-inline: 18px; }
.journia-archive [role=search] input:focus-visible { outline-offset: -2px; }
.journia-archive select, .journia-archive [data-grid-archive] > div:last-child button { border-radius: 99px; }
.journia-archive [data-grid-archive] > div:first-child { margin-bottom: 30px; }
.journia-archive [data-overlay] > a { aspect-ratio: 1.35; }
.journia-article-cover img { display: block; width: 100%; height: 100%; object-fit: cover; }
.journia-article-authors p { color: #fff; }
.journia-feature-link { margin-inline-start: auto; }
.journia-policy-nav a[aria-current=page] { text-decoration: underline; text-underline-offset: 6px; }
.journia-policy-row > [data-direction] { grid-template-columns: 1fr 2fr; }
@container (max-width: 650px) {
  .journia-nav nav { justify-content: end; }
  .journia-header > [data-direction] { gap: 4px; }
  .journia-latest-columns > [data-direction] { grid-template-columns: minmax(0, 1fr); }
  .journia-latest article[data-variant] > a { grid-template-columns: minmax(0, 1fr) clamp(56px, 16cqw, 68px); }
  .journia-archive [role=search] { top: -114px; }
  .journia-policy-row > [data-direction] { grid-template-columns: minmax(0, 1fr); }
  .journia-feature-link { margin-inline-start: 0; }
}
`;
