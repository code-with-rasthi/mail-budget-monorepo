"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { createWelcomeDesign, openWelcomeDesign, welcomePersonalization, welcomeStarter, welcomeStarters, type WelcomeDesign, type WelcomeSettings } from "@/content/welcome-email";
import { renderNewsletter } from "@/puck/newsletter/render";
import { EmailPreview } from "../editor/email-preview";
import { welcomeEmailEditorHref } from "@/lib/editor-routes";
import { canEditPublication } from "@/dashboard/account";
import type { Publication } from "@/dashboard/model";
import { api } from "@/lib/api";
import { Button, Panel } from "./ui";
import s from "./dashboard.module.css";

export function WelcomeEmailSettings({ publication }: { publication: Publication }) {
  const id = useId();
  const path = "/publications/" + publication.id + "/welcome-email";
  const canEdit = canEditPublication(publication);
  const [settings, setSettings] = useState<WelcomeSettings>();
  const [enabled, setEnabled] = useState(false);
  const [preview, setPreview] = useState<WelcomeDesign>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<Error>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const { name, logoUrl, mailingAddress } = publication;
  const canShowTemplates = canEdit && !!settings;
  const currentDesign = useMemo(() => settings ? openWelcomeDesign(settings, name) : null, [settings, name]);
  const templates = useMemo(() => {
    if (!canShowTemplates) return [];
    const previewContext = {
      baseUrl: window.location.origin,
      publication: { name, logoUrl, mailingAddress },
      personalize: welcomePersonalization("Sara"),
    };
    return welcomeStarters.map((starter) => {
      const design = createWelcomeDesign(starter.id, name);
      const { html } = renderNewsletter(design.email, { ...previewContext, body: design.body });
      return { ...starter, design, html };
    });
  }, [canShowTemplates, name, logoUrl, mailingAddress]);

  useEffect(() => {
    if (!canEdit) return;
    let active = true;
    api<WelcomeSettings>(path + "/design")
      .then((value) => { if (active) { setSettings(value); setEnabled(value.enabled); } })
      .catch((problem: Error) => { if (active) setError(problem); });
    return () => { active = false; };
  }, [attempt, canEdit, path]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || saving || enabled === settings.enabled) return;
    setSaved(false);
    setError(undefined);
    setSaving(true);
    try {
      const updated = await api<WelcomeSettings>(path, { method: "PATCH", body: { enabled } });
      setSettings(updated);
      setEnabled(updated.enabled);
      setSaved(true);
    } catch (problem) {
      setError(problem instanceof Error ? problem : new Error("Couldn’t save the welcome email."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={s.welcomeSettings}>
    <Panel className={s.settingsPanel}>
      <h2>Welcome email</h2>
      <p>Prepare a message for new subscribers. Sending becomes available when email delivery is connected.</p>
      {!canEdit ? (
        <p>Publication owners and admins can manage the welcome email.</p>
      ) : settings ? (
        <>
        {currentDesign ? (
          <div className={s.settingsDraftRow}>
            <div>
              <strong>{settings.subject || "Welcome email draft"}</strong>
              <p className={s.muted}>{welcomeStarter(currentDesign.starter)?.name ?? "Existing message"}</p>
            </div>
            <div className={s.actions}>
              <Button onClick={() => setPreview(currentDesign)}>Preview</Button>
              <Link className={s.button + " " + s.primary} href={welcomeEmailEditorHref(publication.id)}>Edit welcome email</Link>
            </div>
          </div>
        ) : (
          <p className={s.muted}>Choose a template below to create your welcome email.</p>
        )}
        <form onSubmit={save}>
          <label className={s.notificationRow}>
            <span>
              <strong>Enable welcome email</strong>
              <small id={id} className={s.settingsHint}>Send the message after a new subscriber signs up.</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              className={s.settingsSwitch}
              aria-label="Enable welcome email"
              aria-describedby={id}
              checked={enabled}
              disabled={saving || (!currentDesign && !settings.enabled)}
              onChange={(event) => { setEnabled(event.target.checked); setSaved(false); setError(undefined); }}
            />
          </label>
          {error && <p className={s.error} role="alert">{error.message}</p>}
          <div className={s.formActions}>
            <Button type="submit" variant="primary" disabled={saving || enabled === settings.enabled}>
              {saving ? "Saving…" : "Save delivery setting"}
            </Button>
          </div>
          {saved && <p role="status" className={s.muted}>Welcome email saved.</p>}
        </form>
        </>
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
    {canShowTemplates && (
      <section className={s.welcomeTemplateGallery} aria-labelledby={id + "-templates"}>
        <h2 id={id + "-templates"}>Welcome email templates</h2>
        <div className={s.welcomeTemplateGrid}>
          {templates.map((template) => (
            <article className={s.welcomeTemplateCard} key={template.id}>
              <div className={s.welcomeTemplateVisual} aria-hidden="true">
                <div className={s.welcomeTemplateThumbnail}>
                  <iframe
                    title={template.name + " thumbnail"}
                    tabIndex={-1}
                    sandbox=""
                    referrerPolicy="no-referrer"
                    srcDoc={template.html}
                  />
                </div>
              </div>
              <div className={s.welcomeTemplateInfo}>
                <h3>{template.name}</h3>
                <p>{template.description}</p>
                <div className={s.actions}>
                  <Button onClick={() => setPreview(template.design)}
                    aria-label={"Preview " + template.name}>Preview</Button>
                  <Link className={s.button + " " + s.primary} href={welcomeEmailEditorHref(publication.id, template.id)}
                    aria-label={"Use " + template.name}>Use template</Link>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>
    )}
    {preview && (
      <EmailPreview
        data={preview.email}
        welcomeBody={preview.body}
        publication={{ name, logoUrl, mailingAddress }}
        onClose={() => setPreview(undefined)}
      />
    )}
    </div>
  );
}
