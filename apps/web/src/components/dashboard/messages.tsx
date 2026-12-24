"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { can } from "@/dashboard/access";
import {
  answerText,
  emptyReason,
  formLabel,
  messageEmail,
  messageForms,
  messagePreview,
  messageSender,
  pickForm,
  RECEIVER_STATUS,
  receiverRole,
  receiversWarning,
  replyLink,
  type FormSummary,
  type Message,
  type Receiver,
  type ReceiverList,
} from "@/dashboard/messages";
import {
  addReceiver,
  deleteMessage,
  getMessage,
  listForms,
  listMessages,
  listReceivers,
  removeReceiver,
  resendConfirmation,
  setFormPaused,
  setReceiversEnabled,
  type ReceiverChange,
} from "@/dashboard/messages-api";
import type { Publication } from "@/dashboard/model";
import { useDashboard } from "@/dashboard/store";
import { useWebsiteOverview } from "@/dashboard/website-api";
import type { ApiError } from "@/lib/api";
import { Icon } from "./icon";
import { SettingsToggle } from "./settings-toggle";
import { Badge, Button, Field, Modal, Panel } from "./ui";
import s from "./dashboard.module.css";
import m from "./messages.module.css";

const time = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });
const errorText = (problem: unknown) =>
  (problem as Partial<ApiError>).message || "Something went wrong. Please try again.";

/** Takes what an email link asked for out of the address, once it was used. */
function clearLink() {
  const url = new URL(window.location.href);
  url.searchParams.delete("form");
  url.searchParams.delete("message");
  window.history.replaceState(null, "", url.pathname + url.search + url.hash);
}

export function MessagesScreen() {
  const { publication } = useDashboard();
  return (
    <div className={s.settingsStack} key={publication.id}>
      <Messages publication={publication} />
      <Receivers publication={publication} />
    </div>
  );
}

function EmptyState({ title, text, link }: { title: string; text: string; link?: string }) {
  return (
    <div className={s.postsEmpty}>
      <span aria-hidden="true">
        <Icon name="message" size={44} />
      </span>
      <h3>{title}</h3>
      <p>{text}</p>
      {link && (
        <Link className={`${s.button} ${s.secondary}`} href="/dashboard/website">
          {link}
        </Link>
      )}
    </div>
  );
}

function Messages({ publication }: { publication: Publication }) {
  const { notify } = useDashboard();
  const website = useWebsiteOverview(publication.id);
  const [forms, setForms] = useState<FormSummary[]>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [link] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return { form: params.get("form"), message: params.get("message") };
  });
  const [selected, setSelected] = useState(link.form);
  const [busy, setBusy] = useState(false);
  const canManage = can(publication, "forms.manage");

  useEffect(() => {
    let active = true;
    listForms(publication.id).then(
      (items) => active && setForms(items),
      (problem) => active && setError(errorText(problem)),
    );
    return () => {
      active = false;
    };
  }, [publication.id, attempt]);

  const failure = error || (website.load.state === "error" ? website.load.message : "");
  if (failure)
    return (
      <Panel className={s.settingsPanel}>
        <h2>Messages</h2>
        <p className={s.settingsError} role="alert">
          {failure}
        </p>
        <Button
          onClick={() => {
            setError("");
            setAttempt((value) => value + 1);
            website.reload();
          }}
        >
          Try again
        </Button>
      </Panel>
    );
  if (!forms || website.load.state !== "ready")
    return (
      <Panel className={s.settingsPanel}>
        <h2>Messages</h2>
        <p role="status">Loading messages…</p>
      </Panel>
    );

  const empty = emptyReason(forms, !!website.load.value?.published);
  if (empty)
    return (
      <Panel className={s.settingsPanel}>
        {empty === "not-published" ? (
          <EmptyState
            title="Your website isn’t published yet"
            text="Publish a website with a contact form. Messages from visitors will appear here."
            link="Go to your website"
          />
        ) : (
          <EmptyState
            title="No form on your website"
            text="Add a Form block to a page, such as Contact, and publish your website."
            link="Go to your website"
          />
        )}
      </Panel>
    );

  const form = pickForm(forms, selected)!;
  const paused = !form.acceptingSubmissions;
  const choices = messageForms(forms);

  async function togglePaused() {
    setBusy(true);
    try {
      await setFormPaused(publication.id, form.id, !paused);
      setForms((current) =>
        current?.map((entry) =>
          entry.id === form.id ? { ...entry, acceptingSubmissions: paused } : entry,
        ),
      );
      notify(paused ? "The form accepts messages again." : "The form is paused.");
    } catch (problem) {
      notify(errorText(problem));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel className={s.settingsPanel}>
      <div className={m.toolbar}>
        {choices.length > 1 ? (
          <Field label="Form">
            <select value={form.id} onChange={(event) => setSelected(event.target.value)}>
              {choices.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {formLabel(entry)} ({entry.submissionCount})
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <h2>{formLabel(form)}</h2>
        )}
        <div className={m.actions}>
          <Button
            onClick={() => {
              setForms(undefined);
              setAttempt((value) => value + 1);
            }}
          >
            Refresh
          </Button>
          {canManage && form.isLive && (
            <Button disabled={busy} onClick={() => void togglePaused()}>
              {paused ? "Resume form" : "Pause form"}
            </Button>
          )}
        </div>
      </div>
      {!form.isLive ? (
        <p className={m.notice}>This form is no longer on your website. Its messages are kept here.</p>
      ) : (
        paused && (
          <p className={m.notice}>This form is paused. Visitors can see it but can’t send messages.</p>
        )
      )}
      <MessageList
        key={form.id + attempt}
        publicationId={publication.id}
        form={form}
        canDelete={canManage}
        linked={attempt === 0 && form.id === link.form ? link.message : null}
        onDeleted={() =>
          setForms((current) =>
            current?.map((entry) =>
              entry.id === form.id
                ? { ...entry, submissionCount: Math.max(0, entry.submissionCount - 1) }
                : entry,
            ),
          )
        }
      />
    </Panel>
  );
}

function MessageList({
  publicationId,
  form,
  canDelete,
  linked,
  onDeleted,
}: {
  publicationId: string;
  form: FormSummary;
  canDelete: boolean;
  /** The message an email linked to. */
  linked: string | null;
  onDeleted: () => void;
}) {
  const { notify } = useDashboard();
  const [messages, setMessages] = useState<Message[]>();
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [open, setOpen] = useState<Message>();
  const list = useRef<HTMLUListElement>(null);
  const focusFrom = useRef<number | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    listMessages(publicationId, form.id).then(
      ({ items, nextCursor }) => {
        if (!active) return;
        setMessages(items);
        setNext(nextCursor);
      },
      (problem) => active && setError(errorText(problem)),
    );
    return () => {
      active = false;
    };
  }, [publicationId, form.id, attempt]);

  useEffect(() => {
    if (!linked) return;
    let active = true;
    getMessage(publicationId, form.id, linked).then(
      (message) => {
        if (!active) return;
        setOpen(message);
        clearLink();
      },
      (problem: ApiError) => {
        if (!active) return;
        clearLink();
        notify(problem.status === 404 ? "This message was deleted." : errorText(problem));
      },
    );
    return () => {
      active = false;
    };
    // Only when the page opens; `notify` is a new function on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicationId, form.id, linked]);

  // Keyboard users continue at the first message that was added.
  useEffect(() => {
    if (focusFrom.current === null) return;
    list.current?.querySelectorAll("button")[focusFrom.current]?.focus();
    focusFrom.current = null;
  }, [messages]);

  async function loadMore() {
    setLoadingMore(true);
    setError("");
    try {
      const page = await listMessages(publicationId, form.id, next);
      focusFrom.current = messages!.length;
      setMessages((current) => [...(current ?? []), ...page.items]);
      setNext(page.nextCursor);
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      setLoadingMore(false);
    }
  }

  const details = open && (
    <MessageDetails
      message={open}
      form={form}
      canDelete={canDelete}
      onClose={() => setOpen(undefined)}
      onDelete={async () => {
        await deleteMessage(publicationId, form.id, open.id);
        setMessages((current) => current?.filter(({ id }) => id !== open.id));
        setOpen(undefined);
        onDeleted();
        notify("Message deleted.");
      }}
    />
  );
  const problem = error && (
    <p className={s.settingsError} role="alert">
      {error}
    </p>
  );
  if (!messages)
    return (
      <>
        {problem ? (
          <>
            {problem}
            <Button
              onClick={() => {
                setError("");
                setAttempt((value) => value + 1);
              }}
            >
              Try again
            </Button>
          </>
        ) : (
          <p role="status">Loading messages…</p>
        )}
        {details}
      </>
    );
  if (!messages.length && !next)
    return (
      <>
        <EmptyState
          title="No messages yet"
          text="When someone sends this form on your website, their message will appear here."
        />
        {details}
      </>
    );
  return (
    <>
      <ul className={m.list} ref={list} aria-label="Messages, newest first">
        {messages.map((message) => (
          <li key={message.id}>
            <button type="button" className={m.message} onClick={() => setOpen(message)}>
              <strong>{messageSender(message)}</strong>
              <span>{messagePreview(message)}</span>
              <time dateTime={message.createdAt}>{time.format(new Date(message.createdAt))}</time>
            </button>
          </li>
        ))}
      </ul>
      {problem}
      {next && (
        <div className={m.more}>
          <Button disabled={loadingMore} onClick={() => void loadMore()}>
            {loadingMore ? "Loading…" : "Show older messages"}
          </Button>
        </div>
      )}
      {details}
    </>
  );
}

function MessageDetails({
  message,
  form,
  canDelete,
  onClose,
  onDelete,
}: {
  message: Message;
  form: FormSummary;
  canDelete: boolean;
  onClose: () => void;
  onDelete: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const email = messageEmail(message);

  async function remove() {
    setBusy(true);
    setError("");
    try {
      await onDelete();
    } catch (problem) {
      setError(errorText(problem));
      setBusy(false);
    }
  }

  if (confirming)
    return (
      <Modal key="confirm" title="Delete this message?" onClose={() => !busy && setConfirming(false)}>
        <p className={s.settingsDialogText}>
          The message from {messageSender(message)} will be deleted for everyone. You can’t undo this.
        </p>
        {error && (
          <p className={s.settingsError} role="alert">
            {error}
          </p>
        )}
        <div className={s.formActions}>
          <Button disabled={busy} onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          <Button disabled={busy} variant="danger" onClick={() => void remove()}>
            {busy ? "Deleting…" : "Delete message"}
          </Button>
        </div>
      </Modal>
    );
  return (
    <Modal key="message" title={"Message from " + messageSender(message)} onClose={onClose}>
      <dl className={m.answers}>
        {message.fields.map((field) => (
          <div key={field.id}>
            <dt>{field.label || "Field"}</dt>
            <dd>{answerText(field, message.data[field.id]) || "—"}</dd>
          </div>
        ))}
        <div>
          <dt>Received</dt>
          <dd>
            {time.format(new Date(message.createdAt))} · {formLabel(form)}
          </dd>
        </div>
      </dl>
      <div className={`${s.formActions} ${m.dialogActions}`}>
        {canDelete && <Button onClick={() => setConfirming(true)}>Delete</Button>}
        {email ? (
          <a className={`${s.button} ${s.primary} ${m.reply}`} href={replyLink(email)}>
            Reply by email
          </a>
        ) : (
          <Button onClick={onClose}>Close</Button>
        )}
      </div>
    </Modal>
  );
}

function Receivers({ publication }: { publication: Publication }) {
  const { notify } = useDashboard();
  const [list, setList] = useState<ReceiverList>();
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<Receiver>();
  const section = useRef<HTMLDivElement>(null);
  const canManage = can(publication, "forms.manage");
  const loaded = !!list;

  useEffect(() => {
    let active = true;
    listReceivers(publication.id).then(
      (value) => active && setList(value),
      (problem) => active && setLoadError(errorText(problem)),
    );
    return () => {
      active = false;
    };
  }, [publication.id, attempt]);

  // The link in the emails. The messages above still load and push this section down, so it
  // is kept in view for a moment, or until the person moves the page.
  useEffect(() => {
    const above = section.current?.previousElementSibling;
    if (!loaded || !above || window.location.hash !== "#email-receivers") return;
    const observer = new ResizeObserver(() => section.current?.scrollIntoView());
    observer.observe(above);
    const stop = () => observer.disconnect();
    const timer = setTimeout(stop, 3000);
    const moves = ["wheel", "touchstart", "pointerdown", "keydown"];
    for (const move of moves) window.addEventListener(move, stop, { once: true, passive: true });
    return () => {
      stop();
      clearTimeout(timer);
      for (const move of moves) window.removeEventListener(move, stop);
    };
  }, [loaded]);

  async function change(action: () => Promise<ReceiverChange>, done: (result: ReceiverChange) => string) {
    if (busy) return false;
    setBusy(true);
    setError("");
    try {
      const result = await action();
      setList(result);
      if (result.confirmationSent === false)
        setError("We couldn’t send the confirmation email. Press “Send again” in a moment.");
      else notify(done(result));
      return true;
    } catch (problem) {
      setError(errorText(problem));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = String(new FormData(form).get("email") ?? "").trim();
    const added = await change(
      () => addReceiver(publication.id, email),
      ({ confirmationSent }) =>
        confirmationSent ? `We sent a confirmation email to ${email}.` : `${email} gets new messages now.`,
    );
    if (added) form.reset();
  }

  const warning = list && receiversWarning(list);
  return (
    <div id="email-receivers" className={m.receivers} ref={section}>
      <Panel className={s.settingsPanel}>
        <h2>Email receivers</h2>
        <p>These people get an email when someone sends a form on your website.</p>
        {loadError ? (
          <>
            <p className={s.settingsError} role="alert">
              {loadError}
            </p>
            <Button
              onClick={() => {
                setLoadError("");
                setAttempt((value) => value + 1);
              }}
            >
              Try again
            </Button>
          </>
        ) : !list ? (
          <p role="status">Loading email receivers…</p>
        ) : (
          <>
            <div className={s.settingsToggleList + " " + m.switch}>
              <SettingsToggle
                title="Email new messages"
                description={`Up to 100 emails an hour. Every message is also saved on this page.`}
                checked={list.enabled}
                disabled={busy || !canManage}
                onChange={(event) => {
                  const enabled = event.target.checked;
                  void change(
                    () => setReceiversEnabled(publication.id, enabled),
                    () => (enabled ? "Emails are on." : "Emails are off."),
                  );
                }}
              />
            </div>
            {warning && <p className={m.notice}>{warning}</p>}
            {list.items.length > 0 && (
              <ul className={m.list} aria-label="Email receivers">
                {list.items.map((receiver) => {
                  const status = RECEIVER_STATUS[receiver.status];
                  const role = receiverRole(receiver);
                  return (
                    <li key={receiver.id} className={m.receiver}>
                      <div>
                        <strong>{receiver.email}</strong>
                        {(role || status.help) && (
                          <small>{[role, status.help].filter(Boolean).join(" · ")}</small>
                        )}
                      </div>
                      <Badge status={status.badge}>{status.label}</Badge>
                      {canManage && (
                        <div className={m.actions}>
                          {receiver.status === "PENDING" && (
                            <Button
                              disabled={busy}
                              aria-label={"Send the confirmation email to " + receiver.email + " again"}
                              onClick={() =>
                                void change(
                                  () => resendConfirmation(publication.id, receiver.id),
                                  () => `We sent a confirmation email to ${receiver.email}.`,
                                )
                              }
                            >
                              Send again
                            </Button>
                          )}
                          <Button
                            disabled={busy}
                            aria-label={"Remove " + receiver.email}
                            onClick={() => {
                              setError("");
                              setRemoving(receiver);
                            }}
                          >
                            Remove
                          </Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {canManage &&
              (list.items.length < list.max ? (
                <form className={m.add} onSubmit={(event) => void add(event)}>
                  <Field
                    label="Add an email address"
                    hint="People outside your team confirm by email first."
                  >
                    <input
                      type="email"
                      name="email"
                      required
                      maxLength={254}
                      autoComplete="off"
                      placeholder="name@example.com"
                    />
                  </Field>
                  <Button type="submit" variant="primary" disabled={busy}>
                    Add
                  </Button>
                </form>
              ) : (
                <p className={m.add}>You have {list.max} addresses, the most you can add.</p>
              ))}
            {error && !removing && (
              <p className={s.settingsError} role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </Panel>
      {removing && (
        <Modal title="Remove this address?" onClose={() => !busy && setRemoving(undefined)}>
          <p className={s.settingsDialogText}>
            {removing.email} will stop getting emails about new messages.
          </p>
          {error && (
            <p className={s.settingsError} role="alert">
              {error}
            </p>
          )}
          <div className={s.formActions}>
            <Button disabled={busy} onClick={() => setRemoving(undefined)}>
              Cancel
            </Button>
            <Button
              disabled={busy}
              variant="danger"
              onClick={async () => {
                const removed = await change(
                  () => removeReceiver(publication.id, removing.id),
                  () => `${removing.email} was removed.`,
                );
                if (removed) setRemoving(undefined);
              }}
            >
              Remove
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
