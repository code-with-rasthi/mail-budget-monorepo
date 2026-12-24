"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { EditorIcon, type IconName } from "../components/editor/editor-icon";
import { EmailSendCalendar } from "./email-send-calendar";
import {
  destinationChannels, localDateKey, localTimeKey, MAX_TEST_RECIPIENTS, POST_DESTINATIONS, postDestination, reviewEmail, scheduleTime, sendBlocker, testRecipients,
  type DeliveryCheck, type EmailDeliveryActions, type EmailDeliveryStatus, type EmailDispatch, type PostDestination,
} from "./email-delivery";
import { CampaignAudienceControl, type CampaignAudienceState } from "../components/dashboard/campaign-audience";
import { audienceLabel, readerCount } from "../dashboard/campaign-audience-model";
import { useSegmentsApi } from "../dashboard/segment-source";
import { deviceTimeZone, suggestedTimeZone } from "../lib/email-status";
import type { ArticleDocument, NewsletterDesign } from "./model";
import type { EmailFooterPublication } from "../puck/newsletter/footer";
import shell from "../components/editor/editor-shell.module.css";
import styles from "./email-delivery-dialog.module.css";

type Screen = "review" | "test" | "test-result" | "schedule" | "status" | "results";
type Timing = { scheduledAt: string; timeZone: string };

export type DeliveryPost = {
  publicationId: string;
  audience: CampaignAudienceState;
  live: boolean;
  /** It already has an email, so it can't become web only. */
  emailed: boolean;
  onDestination: (channels: ReturnType<typeof destinationChannels>) => void;
  onPublish: () => void;
  onRetrySave: () => void;
};

export function EmailDeliveryDialog({ design, article, publication, timeZone, testAddress = "", post, saveError, saving, writable, actions,
  initial = "review", initialStatus, notes, onClose, onFix, onWriteAnother }: {
  design: NewsletterDesign;
  article: ArticleDocument;
  publication?: EmailFooterPublication;
  timeZone?: string;
  testAddress?: string;
  post: DeliveryPost;
  saveError?: string;
  /** The draft has edits that are still being saved. */
  saving?: boolean;
  writable: boolean;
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
  const selection = post.audience;
  const locked = busy || selection.saving;
  const destination = postDestination(article);
  const webOnly = destination === "web";
  const draftBlocker = sendBlocker({ saveError, saving });
  const blocker = draftBlocker ?? sendBlocker({}, selection);
  const count = blocker ? undefined : selection.count;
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
    if (draftBlocker && !draftBlocker.pending) { setError(draftBlocker.message); return; }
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
    // A scheduled email keeps the content and audience it has.
    if (timing && status?.state === "scheduled") {
      change((id) => actions.reschedule(id, timing));
      return;
    }
    if (blocker) { setError(blocker.message); return; }
    if (!selection.audience || !count || webOnly || needsReview) return;
    const { audience } = selection.audience;
    const request: EmailDispatch = timing
      ? { audience, warningsAccepted: acceptedWarnings, when: "later", ...timing }
      : { audience, warningsAccepted: acceptedWarnings, when: "now" };
    void run(async () => {
      const next = await actions.send(request).catch((problem) => {
        // The readers may have changed since they were counted.
        selection.refresh();
        throw problem;
      });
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
      go("status");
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
    selection.refresh();
    go("review");
  }

  function close() {
    if (locked) return;
    if ((screen === "test" || screen === "test-result") && testFrom === "review") go("review");
    else if (screen === "schedule") go(status?.state === "scheduled" ? "status" : "review");
    else onClose();
  }

  function fix(check: DeliveryCheck) {
    if (locked) return;
    onClose();
    onFix(check);
  }

  const readers = count === undefined ? undefined : readerCount(count, !useSegmentsApi);
  const sendLabel = readers ? `Send to ${readers}` : "Send email";
  const canSend = !!count && writable && !busy;
  const formatDate = (day: string) => new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
  const showStatus = screen === "status" && status;
  const sent = status?.audience && audienceLabel(status.audience, selection.segments);
  const sentTo = sent && ["To " + sent.label, sent.details].filter(Boolean).join(" · ");
  const statusText = status?.state === "scheduled" && status.scheduledAt
    ? new Date(status.scheduledAt).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short", timeZone: status.timeZone })
    : undefined;
  const headline = screen === "review" ? webOnly ? saveError ? "Not ready to publish" : "Ready to publish"
      : needsReview ? `${problems.length} ${problems.length === 1 ? "thing" : "things"} to fix first`
      : blocker && !blocker.pending ? "Not ready to send" : "Ready to send"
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
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClose={() => {
        // Browsers may close a dialog on a repeated Escape without letting it object.
        if (!dialog.current || dialog.current.open) return;
        dialog.current.showModal();
        close();
      }}>
      <div className={styles.panel}>
        <header className={styles.header} data-centered={centered || undefined}>
          {centered && <span className={styles.resultIcon} data-warning={icon === "alert" || undefined}><EditorIcon name={icon} size={26} /></span>}
          <h2 id={titleId} ref={heading} tabIndex={-1}>{headline}</h2>
          <button type="button" className={styles.close} aria-label="Close email delivery" onClick={close} disabled={locked}>×</button>
        </header>
        {error && <p className={styles.error} role="alert">{error}</p>}

        {screen === "review" && (
          <>
            <p className={styles.subtitle}>{webOnly ? "This post goes on your website. Nobody is emailed."
              : needsReview ? "Review these checks before continuing."
              : blocker ? blocker.pending ? "One moment." : "Resolve the problem below to continue."
              : problems.length ? "You chose to continue with the warnings below." : "Everything looks good."}</p>
            {saveError && <div className={styles.saveProblem}>
              <p className={styles.error} role="alert">{saveError}</p>
              {writable && <button type="button" onClick={post.onRetrySave}>Try saving again</button>}
            </div>}
            {!webOnly && <ul className={styles.checks} aria-label="Pre-send checks">
              {orderedChecks.map((item) => <li key={item.kind} data-warning={item.tone !== "pass" || undefined}>
                <span className={styles.checkIcon}><EditorIcon name={item.tone === "pass" ? "check" : "alert"} size={16} /></span>
                <div><strong>{item.title}</strong><p>{item.detail}</p></div>
                {item.fix && <button type="button" disabled={locked} onClick={() => fix(item)}>{item.fix.label}</button>}
              </li>)}
            </ul>}
            <div className={styles.fields}>
              {!webOnly && <div className={styles.audience}>
                <CampaignAudienceControl compact publicationId={post.publicationId} state={post.audience} disabled={!writable || busy} />
              </div>}
              <label>Post to<select value={destination} disabled={!writable || locked}
                onChange={(event) => post.onDestination(destinationChannels(event.target.value as PostDestination))}>
                {Object.entries(POST_DESTINATIONS).map(([key, label]) =>
                  <option key={key} value={key} disabled={key === "web" && post.emailed}>{label}</option>)}
              </select></label>
            </div>
            {!webOnly && !saveError && blocker && <div className={styles.saveProblem} role="status">
              <p className={blocker.pending ? undefined : styles.error}>{blocker.message}</p>
              {!draftBlocker && !selection.sample && selection.error && !selection.saving && !selection.saveError && !selection.missing && <button type="button" onClick={selection.refresh}>Try again</button>}
            </div>}
            {!webOnly && !needsReview && notes && <div className={styles.notes}>{notes}</div>}
            {webOnly ? <Actions>
              <button type="button" className={shell.pagePrimary} disabled={!writable || locked || !!saveError} onClick={post.onPublish}>
                {post.live ? "Publish changes on the web" : "Publish on the web"}
              </button>
            </Actions> : needsReview ? <Actions>
              {!blocked && <button type="button" disabled={locked} onClick={() => setAcceptedWarnings(true)}>Continue anyway</button>}
              <button type="button" className={shell.pagePrimary} disabled={locked} onClick={() => fix(problems[0])}>Fix {problems.length === 1 ? "it" : "them"} now</button>
            </Actions> : <Actions>
              <button type="button" className={styles.schedule} aria-label="Schedule this email" title="Schedule" disabled={!canSend}
                onClick={() => { setWhen("later"); go("schedule"); }}><EditorIcon name="clock" size={18} /></button>
              <button type="button" disabled={locked || !!saveError} onClick={() => { setTestFrom("review"); go("test"); }}>Send a test first</button>
              <button type="button" disabled={!canSend} className={shell.pagePrimary} onClick={() => dispatch()}>{busy ? "Submitting…" : sendLabel}</button>
            </Actions>}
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
            : `${status.state === "sent" ? "It went to" : "It’s going to"} ${status.recipientCount === undefined ? "your selected readers" : readerCount(status.recipientCount)}.`}</p>
          {status.state === "scheduled" && <>
            <p className={styles.hint}><EditorIcon name="clock" size={15} />Edits you make now won’t be in this email. To include them, cancel it and send again.</p>
            <div className={styles.stop}>
              <span>{sentTo}{status.recipientCount !== undefined && <><br />{readerCount(status.recipientCount)} when it was scheduled. The final list is made when it goes out.</>}</span>
              <button type="button" disabled={busy} onClick={() => change(actions.cancel)}>Cancel this email</button>
            </div>
          </>}
          {(status.state === "sending" || status.state === "sent") && sentTo && <p className={styles.centered}>{sentTo}</p>}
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
