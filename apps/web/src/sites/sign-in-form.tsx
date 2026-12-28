"use client";
import { useState, type FormEvent } from "react";
import { EmailForm } from "@/puck/website/widgets";
import type { EmailFormStyle } from "@/puck/website/model";
import { useWebsiteEnvironment } from "@/puck/website/environment";
import { LINK_SENT, currentPage, requestSignInLink } from "@/lib/reader-sign-in";

/** The owner's sign-in form. It works on a published website, and is a picture of itself elsewhere. */
export function SignInForm({ formLabel, ...style }: EmailFormStyle & { formLabel: string }) {
  const { published, editing, publicationSlug } = useWebsiteEnvironment();
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const form = { ...style, formLabel, showEmailLabel: true, fallbackLabel: "Sign in" };
  if (!published || editing || !publicationSlug) return <EmailForm {...form} />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const email = String(new FormData(event.currentTarget).get("email"));
    setSubmitting(true);
    setMessage("Sending…");
    try {
      await requestSignInLink(publicationSlug!, { email, returnTo: currentPage() });
      setMessage(LINK_SENT);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setSubmitting(false);
    }
  }
  return <EmailForm {...form} submitting={submitting} message={message} onSubmit={submit} />;
}
