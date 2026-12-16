"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { canEditPublication } from "@/dashboard/account";
import type { Publication } from "@/dashboard/model";
import { api, ApiError } from "@/lib/api";
import { Button, Field, Panel } from "./ui";
import s from "./dashboard.module.css";

type WelcomeEmail = { enabled: boolean; subject: string; body: string };

export function WelcomeEmailSettings({ publication }: { publication: Publication }) {
  const id = useId();
  const path = "/publications/" + publication.id + "/welcome-email";
  const canEdit = canEditPublication(publication);
  const [settings, setSettings] = useState<WelcomeEmail>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<Error>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!canEdit) return;
    let active = true;
    api<WelcomeEmail>(path)
      .then((value) => { if (active) setSettings(value); })
      .catch((problem: Error) => { if (active) setError(problem); });
    return () => { active = false; };
  }, [attempt, canEdit, path]);

  function edit(changes: Partial<WelcomeEmail>) {
    if (!settings) return;
    setSettings({ ...settings, ...changes });
    setSaved(false);
    setError(undefined);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || saving) return;
    setSaved(false);
    setError(undefined);
    setSaving(true);
    try {
      setSettings(await api<WelcomeEmail>(path, { method: "PUT", body: settings }));
      setSaved(true);
    } catch (problem) {
      setError(problem instanceof Error ? problem : new Error("Couldn’t save the welcome email."));
    } finally {
      setSaving(false);
    }
  }

  const subjectError = error instanceof ApiError ? error.field("subject") : undefined;
  const bodyError = error instanceof ApiError ? error.field("body") : undefined;

  return (
    <Panel className={s.settingsPanel}>
      <h2>Welcome email</h2>
      <p>Prepare a message for new subscribers. Sending becomes available when email delivery is connected.</p>
      {!canEdit ? (
        <p>Publication owners and admins can manage the welcome email.</p>
      ) : settings ? (
        <form onSubmit={save}>
          <label className={s.notificationRow}>
            <span>
              <strong>Enable welcome email</strong>
              <small id={id} className={s.welcomeEmailHint}>Send the message after a new subscriber signs up.</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              className={s.welcomeEmailSwitch}
              aria-label="Enable welcome email"
              aria-describedby={id}
              checked={settings.enabled}
              disabled={saving}
              onChange={(event) => edit({ enabled: event.target.checked })}
            />
          </label>
          <Field label="Subject" error={subjectError}>
            <input
              name="subject"
              type="text"
              value={settings.subject}
              maxLength={200}
              placeholder={"Welcome to " + publication.name}
              required={settings.enabled}
              disabled={saving}
              aria-invalid={!!subjectError}
              onChange={(event) => edit({ subject: event.target.value })}
            />
          </Field>
          <Field label="Message body" error={bodyError}>
            <textarea
              name="body"
              value={settings.body}
              maxLength={10000}
              rows={5}
              placeholder="Thanks for subscribing! Here’s what you can expect from us."
              required={settings.enabled}
              disabled={saving}
              aria-invalid={!!bodyError}
              onChange={(event) => edit({ body: event.target.value })}
            />
          </Field>
          {error && !subjectError && !bodyError && <p className={s.error} role="alert">{error.message}</p>}
          <div className={s.formActions}>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? "Saving…" : "Save welcome email"}
            </Button>
          </div>
          {saved && <p role="status" className={s.muted}>Welcome email saved.</p>}
        </form>
      ) : error ? (
        <>
          <p className={s.error} role="alert">{error.message}</p>
          <Button onClick={() => { setError(undefined); setAttempt((value) => value + 1); }}>
            Try again
          </Button>
        </>
      ) : (
        <p role="status">Loading welcome email settings…</p>
      )}
    </Panel>
  );
}
