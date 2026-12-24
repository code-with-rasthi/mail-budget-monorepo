"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { EditorIcon, type IconName } from "../components/editor/editor-icon";
import { EmailSendCalendar } from "./email-send-calendar";
import {
  EMAIL_AUDIENCES, localDateKey, localTimeKey, MAX_TEST_RECIPIENTS, reviewEmail, scheduleTime, testRecipients,
  type DeliveryCheck, type EmailAudience, type EmailDeliveryActions, type EmailDeliveryStatus, type EmailDispatch,
} from "./email-delivery";
import { deviceTimeZone, suggestedTimeZone } from "../lib/email-status";
import type { ArticleDocument, NewsletterDesign } from "./model";
import type { EmailFooterPublication } from "../puck/newsletter/footer";
import shell from "../components/editor/editor-shell.module.css";
import styles from "./email-delivery-dialog.module.css";

type Screen = "review" | "test" | "test-result" | "schedule" | "status" | "results";
type Timing = { scheduledAt: string; timeZone: string };

const people = (count: number) => `${count.toLocaleString()} ${count === 1 ? "person" : "people"}`;

export function EmailDeliveryDialog({ design, article, publication, timeZone, testAddress = "", audienceCounts, initialAudience = "EVERYONE", targeted = false, actions,
  initial = "review", initialStatus, notes, onClose, onFix, onWriteAnother }: {
  design: NewsletterDesign;
  article: ArticleDocument;
  publication?: EmailFooterPublication;
  timeZone?: string;
  testAddress?: string;
  audienceCounts?: Partial<Record<EmailAudience, number>>;
  initialAudience?: EmailAudience;
  /** Goes to the segments saved on the post, so the audience can't be changed here. */
  targeted?: boolean;
  actions: EmailDeliveryActions;
  initial?: "review" | "test";
  /** The email this post already has. The dialog opens on it instead of the checks. */
  initialStatus?: EmailDeliveryStatus;
  /** What else happens when the post is sent, shown before the Send button. */
  notes?: ReactNode;
  onClose: () => void;
  onFix: (check: DeliveryCheck) => void;
  onWriteAnother?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const url = typeof window === "undefined" ? undefined : window.location.origin;
  const review = useMemo(() => reviewEmail(design, article, publication, url), [design, article, publication, url]);
  const [screen, setScreen] = useState<Screen>(initial === "review" && initialStatus ? "status" : initial);
  const [audience, setAudience] = useState<EmailAudience>(initialAudience);
  const [acceptedWarnings, setAcceptedWarnings] = useState(false);
  const [addresses, setAddresses] = useState([testAddress]);
  const [testFrom, setTestFrom] = useState<"review" | "editor">(initial === "test" ? "editor" : "review");
  const localZone = deviceTimeZone();
  const [zone, setZone] = useState(() => suggestedTimeZone(timeZone));
  const [date, setDate] = useState(() => localDateKey(new Date(Date.now() + 86_400_000), zone));
  const [time, setTime] = useState("09:00");
  const [when, setWhen] = useState<"now" | "later">("later");
  const [status, setStatus] = useState(initialStatus);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState("");
  const problems = review.checks.filter((item) => item.tone !== "pass");
  const blocked = problems.some((item) => item.tone === "blocking");
  const needsReview = problems.length > 0 && (!acceptedWarnings || blocked);
  const count = audienceCounts?.[audience];
  const cancelBy = status?.canCancelUntil;
  const secondsLeft = cancelBy ? Math.max(0, Math.ceil((Date.parse(cancelBy) - now) / 1000)) : 0;

  useEffect(() => {
    const element = dialog.current!;
    const previous = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  useEffect(() => { heading.current?.focus(); }, [screen]);
  useEffect(() => {
    if (!cancelBy || !secondsLeft) return;
    const timer = window.setTimeout(() => setNow(Date.now()), 500);
    return () => window.clearTimeout(timer);
  }, [cancelBy, now, secondsLeft]);
  useEffect(() => {
    if (!status?.id || (screen !== "status" && screen !== "results") || status.state === "cancelled") return;
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (pending || busyRef.current) return;
      pending = true;
      try {
        const next = await actions.getStatus(status.id);
        if (active && !busyRef.current) {
          setNow(Date.now());
          setStatus((current) => current?.state === "cancelled" ? current : next);
        }
      } catch {
        // Keep the last known status during a temporary connection failure.
      } finally {
        pending = false;
      }
    };
    const timer = window.setInterval(() => void refresh(), 4000);
    return () => { active = false; window.clearInterval(timer); };
  }, [actions, screen, status?.id, status?.state]);

  function go(next: Screen) {
    setError("");
    setScreen(next);
  }

  async function run(operation: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "This action couldn’t be completed. Try again.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function sendTest() {
    const validation = testRecipients(addresses);
    if (!validation.addresses) { setError(validation.error); return; }
    const recipients = validation.addresses;
    void run(async () => {
      await actions.sendTest(recipients);
      setAddresses(recipients);
      go("test-result");
    });
  }

  function dispatch(timing?: Timing) {
    if (needsReview || count === 0) return;
    const request: EmailDispatch = timing
      ? { audience, warningsAccepted: acceptedWarnings, when: "later", ...timing }
      : { audience, warningsAccepted: acceptedWarnings, when: "now" };
    void run(async () => {
      const next = timing && status?.state === "scheduled"
        ? await actions.reschedule(status.id, timing)
        : await actions.send(request);
      setNow(Date.now());
      setStatus(next);
      go("status");
    });
  }

  function schedule() {
    if (when === "now") { dispatch(); return; }
    const value = scheduleTime(date, time, zone);
    if (value.error !== undefined) { setError(value.error); return; }
    dispatch(value);
  }

  function change(operation: (id: string) => Promise<EmailDeliveryStatus>) {
    if (!status) return;
    void run(async () => {
      const next = await operation(status.id);
      setNow(Date.now());
      setStatus(next);
    });
  }

  function changeTime() {
    if (status?.scheduledAt) {
      const planned = new Date(status.scheduledAt);
      const plannedZone = status.timeZone ?? zone;
      setZone(plannedZone);
      setDate(localDateKey(planned, plannedZone));
      setTime(localTimeKey(planned, plannedZone));
    }
    setWhen("later");
    go("schedule");
  }

  function startOver() {
    setStatus(undefined);
    go("review");
  }

  function close() {
    if (busy) return;
    if ((screen === "test" || screen === "test-result") && testFrom === "review") go("review");
    else if (screen === "schedule") go(status?.state === "scheduled" ? "status" : "review");
    else onClose();
  }

  function fix(check: DeliveryCheck) {
    onClose();
    onFix(check);
  }

  const sendLabel = count === undefined ? `Send to ${EMAIL_AUDIENCES[audience].toLowerCase()}` : `Send to ${people(count)}`;
  const formatDate = (day: string) => new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
  const showStatus = screen === "status" && status;
  const statusText = status?.state === "scheduled" && status.scheduledAt
    ? new Date(status.scheduledAt).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short", timeZone: status.timeZone })
    : undefined;
  const headline = screen === "review" ? needsReview ? `${problems.length} ${problems.length === 1 ? "thing" : "things"} to fix first` : "Ready to send"
    : screen === "test" ? "Send a test"
    : screen === "test-result" ? "Test email sent"
    : screen === "schedule" ? "When should it go out?"
    : screen === "results" ? "Delivery results"
    : status?.state === "scheduled" ? "Your email is scheduled"
    : status?.state === "failed" ? "Email delivery needs attention"
    : status?.state === "cancelled" ? "Sending stopped"
    : status?.state === "sent" ? "Your email was sent" : "Your email is on its way";
  const centered = !!showStatus || screen === "test-result";
  const icon: IconName = status?.state === "scheduled" && showStatus ? "calendar" : status?.state === "failed" && showStatus ? "alert" : "check";
  const panelWidth = screen === "review" || screen === "results" ? "wide" : centered ? "result" : undefined;
  const orderedChecks = needsReview ? [...problems, ...review.checks.filter((item) => item.tone === "pass")] : review.checks;

  return (
    <dialog ref={dialog} className={`${shell.pageDialog} ${styles.dialog}`} data-width={panelWidth} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); close(); }}>
      <div className={styles.panel}>
        <header className={styles.header} data-centered={centered || undefined}>
          {centered && <span className={styles.resultIcon} data-warning={icon === "alert" || undefined}><EditorIcon name={icon} size={26} /></span>}
          <h2 id={titleId} ref={heading} tabIndex={-1}>{headline}</h2>
          <button type="button" className={styles.close} aria-label="Close email delivery" onClick={close} disabled={busy}>×</button>
        </header>
        {error && <p className={styles.error} role="alert">{error}</p>}

        {screen === "review" && (
          <>
            <p>{needsReview ? "Review these checks before continuing." : "Review the recipients and timing before sending."}</p>
            <ul className={styles.checks} aria-label="Pre-send checks">
              {orderedChecks.map((item) => <li key={item.kind} data-warning={item.tone !== "pass" || undefined}>
                <span className={styles.checkIcon}><EditorIcon name={item.tone === "pass" ? "check" : "alert"} size={16} /></span>
                <div><strong>{item.title}</strong><p>{item.detail}</p></div>
                {item.fix && <button type="button" onClick={() => fix(item)}>{item.fix.label}</button>}
              </li>)}
            </ul>
            {needsReview ? <Actions>
              {!blocked && <button type="button" onClick={() => setAcceptedWarnings(true)}>Send anyway</button>}
              <button type="button" className={shell.pagePrimary} onClick={() => fix(problems[0])}>Fix {problems.length === 1 ? "it" : "them"} now</button>
            </Actions> : <>
              <div className={`${styles.fields} ${styles.audienceFields}`}>
                <label>Who gets it<select value={audience} disabled={busy || targeted} onChange={(event) => setAudience(event.target.value as EmailAudience)}>
                  {Object.entries(EMAIL_AUDIENCES).map(([key, label]) => {
                    const size = audienceCounts?.[key as EmailAudience];
                    return <option key={key} value={key}>{targeted ? key === "EVERYONE" ? "Your segments" : `Your segments, ${label.toLowerCase()}` : label}{size === undefined ? "" : `, ${people(size)}`}</option>;
                  })}
                </select></label>
                <label>When<select value="now" disabled={busy} onChange={() => { setWhen("later"); go("schedule"); }}>
                  <option value="now">Now</option><option value="later">Pick a time</option>
                </select></label>
              </div>
              {notes && <div className={styles.notes}>{notes}</div>}
              {count === 0 && <p className={styles.error} role="status">There are no eligible readers in this audience.</p>}
              <Actions>
                <button type="button" disabled={busy} onClick={() => { setTestFrom("review"); go("test"); }}>Send a test first</button>
                <button type="button" disabled={busy || count === 0} className={shell.pagePrimary} onClick={() => dispatch()}>{busy ? "Submitting…" : sendLabel}</button>
              </Actions>
            </>}
          </>
        )}

        {screen === "test" && <form onSubmit={(event) => { event.preventDefault(); sendTest(); }}>
          <p>Send a copy of this email to the addresses below.</p>
          {addresses.map((address, index) => <div className={styles.recipient} key={index}>
            <label>{index === 0 ? "Send to" : `Recipient ${index + 1}`}<input type="email" value={address} required maxLength={254}
              placeholder="editor@example.com" disabled={busy} onChange={(event) => setAddresses((previous) => previous.map((value, i) => i === index ? event.target.value : value))} /></label>
            {index > 0 && <button type="button" aria-label={`Remove recipient ${index + 1}`} disabled={busy}
              onClick={() => setAddresses((previous) => previous.filter((_, i) => i !== index))}>×</button>}
          </div>)}
          {addresses.length < MAX_TEST_RECIPIENTS && <button type="button" className={styles.textButton} disabled={busy} onClick={() => setAddresses((previous) => [...previous, ""])}>
            <EditorIcon name="plus" size={14} /> Add another person
          </button>}
          <Actions><button type="button" disabled={busy} onClick={close}>Cancel</button>
            <button type="submit" className={shell.pagePrimary} disabled={busy}><EditorIcon name="send" size={15} />{busy ? "Submitting…" : "Send test"}</button></Actions>
        </form>}

        {screen === "test-result" && <>
          <p className={styles.centered}>The test is on its way to {addresses.join(", ")}.</p>
          <Actions paired><button type="button" onClick={() => go("test")}>Edit recipients</button>
            <button type="button" className={shell.pagePrimary} onClick={close}>{testFrom === "review" ? "Back to checks" : "Keep editing"}</button></Actions>
        </>}

        {screen === "schedule" && <form onSubmit={(event) => { event.preventDefault(); schedule(); }}>
          <div className={styles.segmented} role="group" aria-label="Send timing">
            <button type="button" aria-pressed={when === "now"} disabled={busy || status?.state === "scheduled"} onClick={() => setWhen("now")}>Now</button>
            <button type="button" aria-pressed={when === "later"} disabled={busy} onClick={() => setWhen("later")}>Pick a time</button>
          </div>
          {when === "later" ? <>
            <EmailSendCalendar date={date} min={localDateKey(new Date(), zone)} onChange={setDate} />
            <div className={styles.fields}>
              <label>Time<input type="time" required disabled={busy} value={time} onChange={(event) => setTime(event.target.value)} /></label>
              <label>Time zone<select value={zone} disabled={busy} onChange={(event) => setZone(event.target.value)}>
                {[...new Set(["UTC", localZone, zone, ...(Intl.supportedValuesOf?.("timeZone") ?? [])])].map((item) =>
                  <option value={item} key={item}>{item.replaceAll("_", " ")}</option>)}
              </select></label>
            </div>
            <p className={styles.hint}><EditorIcon name="clock" size={15} />The date and time use your selected time zone.</p>
          </> : <p>This email uses the recipient selection from your final check.</p>}
          <Actions><button type="button" onClick={close} disabled={busy}>Cancel</button>
            <button type="submit" className={shell.pagePrimary} disabled={busy}>{busy ? "Submitting…" : when === "later" ? `Schedule for ${formatDate(date)}` : sendLabel}</button></Actions>
        </form>}

        {showStatus && <>
          <p className={styles.centered}>{statusText ? `Planned for ${statusText}${status.timeZone ? ` (${status.timeZone})` : ""}.`
            : status.state === "cancelled" ? "Nobody was emailed. You can change the post and send it again."
            : status.state === "failed" ? status.canStartOver ? `Nobody was emailed. ${status.message ?? ""}` : status.message || "Check the delivery results for more information."
            : status.recipientCount === undefined ? `It goes to ${EMAIL_AUDIENCES[status.audience ?? audience].toLowerCase()}.`
            : status.state === "sent" ? `It went to ${people(status.recipientCount)}.`
            : `It’s going to ${people(status.recipientCount)}.`}</p>
          {status.state === "scheduled" && <>
            <p className={styles.hint}><EditorIcon name="clock" size={15} />Edits you make now won’t be in this email. To include them, cancel it and send again.</p>
            <div className={styles.stop}>
              <span>For {EMAIL_AUDIENCES[status.audience ?? audience].toLowerCase()}{status.recipientCount === undefined ? "" : `, ${people(status.recipientCount)} now`}</span>
              <button type="button" disabled={busy} onClick={() => change(actions.cancel)}>Cancel this email</button>
            </div>
          </>}
          {status.state === "sending" && secondsLeft > 0 && <div className={styles.stop}>
            <span>Changed your mind? {secondsLeft} {secondsLeft === 1 ? "second" : "seconds"} left</span>
            <button type="button" disabled={busy} onClick={() => change(actions.cancel)}>Stop sending</button>
          </div>}
          <Actions paired>
            {status.state === "scheduled" ? <button type="button" disabled={busy} onClick={changeTime}>Change the time</button>
              : status.state === "cancelled" || status.canStartOver ? <button type="button" onClick={onClose}>Keep editing</button>
              : status.state === "failed" ? <button type="button" disabled={busy} onClick={() => change(actions.retry)}>Send to the rest</button>
              : <button type="button" disabled={busy} onClick={onWriteAnother ? () => { onClose(); onWriteAnother(); } : onClose}>
                {onWriteAnother ? "Write another" : "Keep editing"}
              </button>}
            {status.state === "scheduled" ? <button type="button" className={shell.pagePrimary} disabled={busy} onClick={onClose}>Keep editing</button>
              : status.state === "cancelled" || status.canStartOver ? <button type="button" className={shell.pagePrimary} onClick={startOver}>{status.state === "cancelled" ? "Send again" : "Try again"}</button>
              : <button type="button" className={shell.pagePrimary} disabled={busy} onClick={() => go("results")}>See results</button>}
          </Actions>
        </>}

        {screen === "results" && status && <>
          <p className={styles.resultSubject}>{status.subject ?? review.subject}</p>
          <div className={styles.progress}><span>Status</span><strong>{{ scheduled: "Scheduled", sending: "Sending", sent: "Sent", failed: "Failed", cancelled: "Cancelled" }[status.state]}</strong></div>
          <dl className={styles.metrics}>
            <div><dt>Recipients</dt><dd>{status.recipientCount?.toLocaleString() ?? "—"}</dd></div>
            <div><dt>Delivered</dt><dd>{status.deliveredCount?.toLocaleString() ?? "—"}</dd></div>
            <div><dt>Bounced</dt><dd>{status.bouncedCount?.toLocaleString() ?? "—"}</dd></div>
          </dl>
          {status.message && <p>{status.message}</p>}
          <Actions><button type="button" onClick={() => go("status")}>Back to status</button>
            <button type="button" className={shell.pagePrimary} onClick={onClose}>Done</button></Actions>
        </>}
      </div>
    </dialog>
  );
}

function Actions({ children, paired }: { children: ReactNode; paired?: boolean }) {
  return <div className={`${shell.pageDialogActions} ${styles.actions}`} data-paired={paired || undefined}>{children}</div>;
}
