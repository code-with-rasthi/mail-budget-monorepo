import { defaultProcessSteps } from "../../builder-model.ts";
import { escapeContent } from "../../../../content/render.ts";

export const PROCESS_TEST_HTML = `<section aria-label="How it works"><svg class="wave" viewBox="0 0 900 140" preserveAspectRatio="none" aria-hidden="true"><path d="M0 24 C120 -10 150 0 320 104 S520 75 620 24 S820 10 900 24" fill="none" stroke="#b7d4ff" stroke-width="2" vector-effect="non-scaling-stroke"/></svg><ol>${defaultProcessSteps.map((step, index) => `<li><span class="marker" aria-hidden="true">${["✉", "✎", "↗"][index]}</span><span class="number" aria-hidden="true">${index + 1}</span><h3>${escapeContent(step.title)}</h3><p>${escapeContent(step.description)}</p></li>`).join("")}</ol></section>`;
export const PROCESS_TEST_CSS = `/* These styles belong to this isolated HTML frame. */
body { margin: 0; background: #fff; color: #102b50; font-family: Arial, sans-serif; }
section { position: relative; padding: 10px 8px 24px; }
.wave { position: absolute; width: 100%; height: 140px; left: 0; top: 10px; }
ol { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 32px; padding: 0; margin: 0; list-style: none; position: relative; }
li { position: relative; min-width: 0; }
li:nth-child(even) { padding-top: 80px; }
.marker { width: 42px; height: 42px; border-radius: 50%; display: flex; justify-content: center; align-items: center; background: white; color: #2370d5; box-shadow: 0 9px 22px #2370d52b; margin-bottom: 24px; position: relative; z-index: 1; font-size: 20px; }
h3 { margin: 0 0 10px; font-size: 17px; line-height: 1.4; max-width: 230px; }
p { margin: 0; font-size: 13px; line-height: 1.5; color: #6d788f; max-width: 260px; }
.number { position: absolute; top: 36px; right: 10%; font-size: 72px; font-weight: 700; line-height: 1; color: #102b500d; }
li:nth-child(even) .number { top: 116px; }
@media (max-width: 620px) {
  .wave { display: none; }
  ol { display: flex; flex-direction: column; gap: 32px; }
  li, li:nth-child(even) { padding: 0 0 0 64px; min-height: 130px; }
  .marker { position: absolute; left: 0; top: 0; }
  li:not(:last-child)::after { content: ''; position: absolute; top: 42px; left: 21px; height: calc(100% - 10px); border-left: 2px solid #b7d4ff; }
  .number, li:nth-child(even) .number { top: 0; right: 0; }
  h3,p { max-width: none; }
}`;
