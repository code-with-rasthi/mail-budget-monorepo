import { draft, nextEmail, type DemoAutomation } from "./automation-demo.ts";
import type { StarterKey } from "./automation-starters.ts";
import type { AutomationReader, AutomationVersion } from "./automations-api";

const day = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * day).toISOString();
const firstNames = ["Sara", "Lena", "Omar", "Daniel", "Priya", "Maya", "Jonas", "Aisha", "Tom", "Ines", "Kofi", "Hana", "Luca", "Nora", "Yusuf", "Ella"];
const lastNames = ["Malik", "Fischer", "Haddad", "Okoye", "Nair", "Lindqvist", "Berg", "Rahman", "Costa", "Petrov", "Mensah", "Sato", "Romano", "Dahl", "Demir", "Wright", "Novak"];

/** Made-up readers. All of them use example.com, which no email can reach. */
export const createSampleReaders = (count: number, prefix: string): AutomationReader[] =>
  Array.from({ length: count }, (_, index) => {
    const first = firstNames[index % firstNames.length];
    const last = lastNames[index % lastNames.length];
    const round = Math.floor(index / (firstNames.length * lastNames.length));
    return {
      id: `${prefix}-${index}`, name: `${first} ${last}`,
      email: `${first}.${last}${round || ""}@example.com`.toLowerCase(),
      signedUpAt: daysAgo(1 + (index % 5)), received: 0, opened: 0, next: null,
    };
  });
/** Who a search finds. The first ones are already inside "Welcome new readers". */
export const sampleReaderPool = createSampleReaders(240, "reader");

/** Puts readers behind their first emails, at different points on the way. */
function waiting(automation: DemoAutomation, count: number) {
  const steps = Object.keys(automation.emails).length;
  automation.readers = sampleReaderPool.slice(0, count).map((reader, index) => {
    const received = 1 + (index % Math.max(1, steps - 1));
    const next = nextEmail(automation, received)!;
    return { ...reader, received, opened: index % 3 === 2 ? received - 1 : received, next: { ...next, at: new Date(Date.now() + (1 + (index % 3)) * day).toISOString() } };
  });
}

type Numbers = Partial<Pick<DemoAutomation, "finished" | "finishedThisMonth" | "sentThisMonth" | "sentLastMonth" | "openRate" | "firstActivatedAt">>;
export function sampleAutomations(version: (starter: StarterKey) => AutomationVersion): DemoAutomation[] {
  const make = (id: string, name: string, starter: StarterKey, state: DemoAutomation["state"], numbers: Numbers, results: [number, number, number][], inside = 0) => {
    const steps = version(starter);
    const automation: DemoAutomation = {
      ...draft("sample-" + id, name, steps), ...numbers, state, live: state === "DRAFT" ? null : steps,
      results: Object.fromEntries(results.map(([got, opened, clicked], index) => ["email_" + (index + 1), { got, opened, clicked }])),
    };
    if (inside) waiting(automation, inside);
    return automation;
  };
  const since = "2026-03-02T09:00:00Z";
  const guide = make("city-guide", "Send the city guide", "send-free-gift", "OFF",
    { finished: 418, openRate: 81.3, firstActivatedAt: since }, [[418, 81.3, 52]]);
  const lostForm = (steps: AutomationVersion): AutomationVersion =>
    ({ ...steps, graph: { ...steps.graph, trigger: { type: "FORM_SUBMITTED", formId: "form-deleted" } } });
  return [
    make("welcome", "Welcome new readers", "welcome-new-readers", "ON",
      { finished: 2940, finishedThisMonth: 384, sentThisMonth: 935, sentLastMonth: 780, openRate: 68.2, firstActivatedAt: since },
      [[3026, 79.4, 31], [2985, 66.1, 24], [2940, 58.7, 18]], 86),
    make("win-back", "Win back quiet readers", "win-back-quiet-readers", "ON",
      { finished: 655, finishedThisMonth: 71, sentThisMonth: 205, sentLastMonth: 168, openRate: 22.4, firstActivatedAt: since },
      [[869, 24.1, 9], [655, 20.2, 6]], 214),
    make("thanks", "Thank new paid readers", "thank-new-paid-readers", "ON",
      { finished: 3168, finishedThisMonth: 100, sentThisMonth: 100, sentLastMonth: 86, openRate: 74.5, firstActivatedAt: since }, [[3168, 74.5, 38]]),
    make("one-year", "Celebrate one year", "celebrate-one-year", "OFF",
      { finished: 530, finishedThisMonth: 44, sentThisMonth: 44, sentLastMonth: 38, openRate: 58.9, firstActivatedAt: since }, [[530, 58.9, 21]]),
    make("gift", "Send a free gift", "send-free-gift", "DRAFT", {}, []),
    { ...guide, ...lostForm(guide), live: lostForm(guide.live!), offReason: "form_deleted" },
  ];
}
