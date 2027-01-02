"use client";
import { useEffect, useState, type FormEvent } from "react";
import type { ApiError } from "@/lib/api";
import { receiverTokenFromHash, sendReceiverLink, type EmailLinkAction } from "@/lib/contact-emails";
import { AuthHeading, FormAlert, Loading, SubmitButton } from "./shell";
import s from "./auth.module.css";

const WORDS = {
  confirm: {
    title: "Get website messages by email?",
    text: "Messages that visitors send through the website’s contact forms will be emailed to you.",
    button: "Yes, send me messages",
    busy: "Confirming…",
    done: "You’re all set",
    doneText: (name: string) =>
      `You’ll get an email when someone sends a message to ${name || "the publication"}. Every email has a link to stop.`,
    broken: "It has expired, was already used, or was replaced by a newer one. Ask the publication to send a new one.",
  },
  stop: {
    title: "Stop website messages?",
    text: "You’ll no longer get an email when a visitor sends a message on this website.",
    button: "Stop these emails",
    busy: "Stopping…",
    done: "You won’t get these emails anymore",
    doneText: () => "The publication can see that you stopped them.",
    broken: "Open the link from the email again, or ask the publication to remove your address.",
  },
  emails: {
    title: "Get the emails you asked for?",
    text: "Someone filled in a form with your email address and asked for these emails. If that was not you, just close this page.",
    button: "Confirm",
    busy: "Confirming…",
    done: "You’re all set",
    doneText: () => "Your email is on its way.",
    // The API does not say which of these it is, on purpose.
    broken: "It is invalid or has expired. A link works once, for 30 minutes. Fill in the form again to get a new one.",
  },
};

/** The page behind a link in an email. Opening it changes nothing; pressing the button does. */
export function ContactEmailLink({ action }: { action: EmailLinkAction }) {
  const words = WORDS[action];
  // null until the link has been read in the browser; "" when it can't be used.
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ name: string }>();

  useEffect(() => {
    function readLink() {
      const { hash, pathname } = window.location;
      if (hash) {
        setToken(receiverTokenFromHash(hash));
        setError("");
        setDone(undefined);
        // Take the secret out of the address bar and history.
        window.history.replaceState(window.history.state, "", pathname);
      } else setToken((current) => current ?? "");
    }
    readLink();
    window.addEventListener("hashchange", readLink);
    return () => window.removeEventListener("hashchange", readLink);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !token) return;
    setBusy(true);
    setError("");
    try {
      setDone({ name: await sendReceiverLink(action, token) });
    } catch (problem) {
      const { status, message } = problem as ApiError;
      if (status === 400) setToken("");
      else setError(message);
    } finally {
      setBusy(false);
    }
  }

  if (token === null) return <Loading label="Opening your link…" />;
  if (done)
    return (
      <div role="status">
        <AuthHeading title={words.done}>{words.doneText(done.name)}</AuthHeading>
      </div>
    );
  if (!token)
    return (
      <div role="alert">
        <AuthHeading title="This link doesn’t work">{words.broken}</AuthHeading>
      </div>
    );
  return (
    <>
      <AuthHeading title={words.title}>{words.text}</AuthHeading>
      <form className={s.form} onSubmit={submit}>
        {error && <FormAlert>{error}</FormAlert>}
        <SubmitButton busy={busy}>{busy ? words.busy : words.button}</SubmitButton>
      </form>
    </>
  );
}
