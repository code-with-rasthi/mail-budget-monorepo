export const pageCss = `
:scope { padding-top: 0; }
.daily-hero h1, .daily-hero p { margin-inline: auto; }
:scope:has(.daily-panel) { background: linear-gradient(#577274 54px, #829799 375px, #a1b1b2 620px, white 875px) !important; }
.daily-carousel :is(h3, p), .daily-archive :is(h3, p) { font-family: var(--font-site-inter, Arial), sans-serif; }
.daily-guides-carousel button:has(> img) { position: relative; }
.daily-guides-carousel button:has(> img)::after {
  content: '▶'; position: absolute; inset: 50% auto auto 50%; translate: -50% -50%;
  border-radius: 50%; width: 48px; height: 48px; display: grid; place-items: center; background: white; color: #1c2425;
}
.daily-story > [data-direction="Grid"] { grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr); }
.daily-story-image img { width: 100%; aspect-ratio: 732 / 460; object-fit: cover; }
.daily-team img { width: 100%; aspect-ratio: 1; object-fit: cover; }
.daily-services-grid > [data-direction="Grid"] { align-items: stretch; }
.daily-service-card { min-height: 185px; }
.daily-service-card img { width: 100%; aspect-ratio: 2.3; object-fit: cover; }
.daily-service-feature img { aspect-ratio: 1.05; }
.daily-service-wide { grid-column: span 2; }
.daily-placements > [data-direction="Grid"] { align-items: stretch; }
.daily-partner-image img { width: 100%; aspect-ratio: 1; object-fit: cover; }
.daily-audience { overflow: hidden; }
.daily-audience-photo { position: absolute; inset: 0; }
.daily-audience-photo img { width: 100%; height: 100%; object-fit: cover; }
.daily-audience-copy { position: relative; z-index: 1; }
.daily-process ol { position: relative; counter-reset: daily-step; }
.daily-process li { position: relative; counter-increment: daily-step; }
.daily-process li::after { border: 0; }
.daily-process li::before {
  content: counter(daily-step); position: absolute; right: 6%; top: 70px;
  font-size: 76px; font-weight: 600; color: #e8eded; line-height: 1;
}
.daily-process li > span { box-shadow: 0 9px 20px #57727444; }
.daily-wave { position: absolute; width: 100%; top: 6px; }
.daily-wave img { width: 100%; height: 156px; object-fit: fill; }
.daily-process-services li:nth-child(2) { margin-top: 105px; }
.daily-process-advertise li:nth-child(2) { margin-top: 50px; }
.daily-process-advertise li:nth-child(3) { margin-top: 105px; }
.daily-cta { position: relative; isolation: isolate; overflow: hidden; }
.daily-cta-art { position: absolute; inset: auto 3% 0 auto; width: 27%; z-index: -1; }
.daily-cta-art img { width: 100%; }
.daily-article h1 { font-family: var(--font-site-inter, Arial), sans-serif; }
.daily-article figure { margin-inline: 0; }
@container (max-width: 760px) {
  .daily-hero h1 { letter-spacing: -.055em; }
  .daily-hero p { font-size: 16px; }
  .daily-story > [data-direction="Grid"] { grid-template-columns: minmax(0, 1fr); }
  .daily-service-wide { grid-column: auto; }
  .daily-cta-art { width: 45%; opacity: .45; }
  .daily-wave { display: none; }
  .daily-process ol { display: grid; grid-template-columns: 1fr; gap: 24px; }
  .daily-process li:nth-child(n) { margin-top: 0; }
  .daily-process li::before { top: 16px; right: 0; }
}
`;

export const headerCss = `
.daily-header > [data-direction] { align-items: center; }
.daily-header > [data-direction] > :nth-child(2) { min-width: 0; }
.daily-header img { width: 126px; height: auto; }
@container (max-width: 760px) {
  .daily-header > [data-direction] > :nth-child(2) { width: auto; margin-inline-start: auto; }
  .daily-header img { width: 102px; }
}
`;

export const footerCss = `
.daily-footer-gradient { background: linear-gradient(180deg, #fff 0%, #c6d0d1 35%, #577274 100%); }
.daily-footer-card > [data-direction="Grid"] { grid-template-columns: minmax(220px, 1.9fr) repeat(3, minmax(0, 1fr)); }
.daily-footer-card img { max-width: 162px; }
.daily-footer-note > [data-direction] { width: 100%; }
.daily-signup-form form { padding: 4px; }
@container (max-width: 740px) {
  .daily-footer-card > [data-direction="Grid"] { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .daily-footer-card > [data-direction] > :first-child { grid-column: 1 / -1; }
}
@container (max-width: 410px) {
  .daily-footer-card > [data-direction="Grid"] { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
`;
