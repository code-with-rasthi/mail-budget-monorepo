import type { ReadyEmailKey } from "./automation-emails.ts";
import { blankGraph, type TriggerType, type WorkflowGraph, type WorkflowStep, type WorkflowTrigger } from "./automation-workflow.ts";

export type StarterKey =
  | "welcome-new-readers" | "thank-new-paid-readers" | "win-back-quiet-readers"
  | "turn-free-into-paid" | "send-free-gift" | "celebrate-one-year";
export type Starter = {
  key: StarterKey;
  name: string;
  /** What starts it, on the goal card. */
  when: string;
  icon: string;
  graph: WorkflowGraph;
  /** The ready-made email of each email step. */
  emails: Record<string, ReadyEmailKey>;
};

const email = (number: number, next: string | null): WorkflowStep => ({ id: "email_" + number, type: "EMAIL", emailRevisionId: null, next });
const wait = (number: number, days: number, next: string): WorkflowStep =>
  ({ id: "wait_" + number, type: "WAIT", amount: days, unit: "DAY", localTime: "09:00", useReaderTimezone: true, next });
const graph = (trigger: WorkflowTrigger, first: string, steps: WorkflowStep[]): WorkflowGraph => ({ ...blankGraph(trigger), first, steps });
const paid = (id: string, no: string): WorkflowStep => ({ id, type: "CHECK", rule: { type: "PAID", planId: null }, yes: null, no });

/** The ready-made goals. Each opens exactly these steps. */
export const starters: Starter[] = [
  {
    key: "welcome-new-readers", name: "Welcome new readers", when: "When someone signs up", icon: "user",
    graph: graph({ type: "SIGNUP" }, "email_1", [email(1, "wait_1"), wait(1, 2, "email_2"), email(2, "wait_2"), wait(2, 3, "email_3"), email(3, null)]),
    emails: { email_1: "welcome", email_2: "stories", email_3: "question" },
  },
  {
    key: "thank-new-paid-readers", name: "Thank new paid readers", when: "When someone starts paying", icon: "star",
    graph: graph({ type: "STARTS_PAYING", planId: null }, "email_1", [email(1, null)]),
    emails: { email_1: "thanks" },
  },
  {
    key: "win-back-quiet-readers", name: "Win back quiet readers", when: "After 30 days without opening", icon: "moon",
    graph: graph({ type: "QUIET", days: 30 }, "email_1", [
      email(1, "wait_1"), wait(1, 7, "check_1"),
      { id: "check_1", type: "CHECK", rule: { type: "OPENED", emailStepId: "email_1" }, yes: null, no: "email_2" },
      email(2, "end_1"), { id: "end_1", type: "END", stopsEmails: true },
    ]),
    emails: { email_1: "missed", email_2: "lastCall" },
  },
  {
    key: "turn-free-into-paid", name: "Turn free readers into paid", when: "When a free reader opens 5 emails", icon: "wallet",
    graph: graph({ type: "FREE_OPEN_THRESHOLD", count: 5 }, "check_1", [
      paid("check_1", "email_1"), email(1, "wait_1"), wait(1, 4, "check_2"), paid("check_2", "email_2"), email(2, null),
    ]),
    emails: { email_1: "invite", email_2: "inviteAgain" },
  },
  {
    key: "send-free-gift", name: "Send a free gift", when: "When someone fills in a form", icon: "gift",
    graph: graph({ type: "FORM_SUBMITTED", formId: null }, "email_1", [email(1, null)]),
    emails: { email_1: "gift" },
  },
  {
    key: "celebrate-one-year", name: "Celebrate one year", when: "One year after signing up", icon: "cake",
    graph: graph({ type: "SPECIAL_DATE", occasion: "SIGNUP_ANNIVERSARY" }, "email_1", [email(1, null)]),
    emails: { email_1: "anniversary" },
  },
];
export const findStarter = (key: string | undefined) => starters.find((starter) => starter.key === key);

/** The designs under "Publinn templates". */
export const emailTemplates: { id: string; name: string; description: string; email: ReadyEmailKey }[] = [
  { id: "warm-welcome", name: "Warm welcome", description: "One photo, a short hello, one button", email: "welcome" },
  { id: "best-stories", name: "Best stories", description: "Three stories in a list", email: "stories" },
  { id: "one-easy-question", name: "One easy question", description: "One question with a few answers", email: "question" },
];

export type StartChoice = {
  type: TriggerType;
  label: string;
  detail: string;
  icon: string;
  trigger: WorkflowTrigger;
  /** The one email "Use the ready-made one" adds, and what the hint says about it. */
  first: { email: ReadyEmailKey; tips: [string, string, string] };
};
const start = (label: string, detail: string, icon: string, trigger: WorkflowTrigger, email: ReadyEmailKey, ...tips: [string, string, string]): StartChoice =>
  ({ type: trigger.type, label, detail, icon, trigger, first: { email, tips } });

/** What can start an automation made from scratch. */
export const startGroups: { title: string; choices: StartChoice[] }[] = [
  {
    title: "New readers",
    choices: [
      start("Signs up", "Joins your newsletter", "user", { type: "SIGNUP" }, "welcome",
        "One email right after signing up", "Say hello and what you write about", "Share your best story"),
      start("Fills in a form", "Any form you choose", "form", { type: "FORM_SUBMITTED", formId: null }, "gift",
        "One email right after the form", "Say thank you for asking", "Give them what you promised"),
      start("Joins a segment", "Such as Most engaged", "users", { type: "SEGMENT_JOINED", segmentId: null }, "stories",
        "One email right after they join", "Say why they get it", "Share your most loved stories"),
    ],
  },
  {
    title: "What they do",
    choices: [
      start("Clicks a link", "In any email or post", "cursorClick", { type: "LINK_CLICKED", url: null }, "stories",
        "One email right after the click", "Keep it about what they clicked", "Share more stories like it"),
      start("Goes quiet", "Opens nothing for a while", "moon", { type: "QUIET", days: 30 }, "missed",
        "One email after a quiet month", "Say that you miss them", "Share what they missed"),
      start("Has a special date", "Such as one year with you", "cake", { type: "SPECIAL_DATE", occasion: "SIGNUP_ANNIVERSARY" }, "anniversary",
        "One email on the day", "Thank them for staying", "Share your favourite story"),
    ],
  },
  {
    title: "Paid plans",
    choices: [
      start("Starts paying", "Any plan or one plan", "star", { type: "STARTS_PAYING", planId: null }, "thanks",
        "One email right after paying", "Say thank you", "Show what they can read now"),
      start("Has a payment problem", "Their card did not work", "card", { type: "PAYMENT_PROBLEM" }, "payment",
        "One email right after the problem", "Say what went wrong", "Link to where they can fix it"),
      start("Stops paying", "Cancels a plan", "close", { type: "STOPS_PAYING", planId: null }, "goodbye",
        "One email right after they stop", "Say they still get free emails", "Ask why they left"),
    ],
  },
];
export const startChoices = startGroups.flatMap((group) => group.choices);

/** The icon for what starts an automation. */
export const triggerIcon = (type: TriggerType) => startChoices.find((choice) => choice.type === type)?.icon ?? "wallet";
