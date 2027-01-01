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
import { siteUrl } from "@/lib/publication";
import { EmailTemplateThumbnail } from "./email-template-thumbnail";
import { Button, Panel } from "./ui";
import { SettingsToggle } from "./settings-toggle";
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
  // Nothing to send yet. A switch that is already on can still be turned off.
  const locked = !!settings && !currentDesign && !settings.enabled;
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
    <div className={s.settingsStack}>
    <Panel className={s.settingsPanel}>
      <h2>Welcome email</h2>
      <p>This email is sent once to each new person who subscribes on your website. Imported subscribers do not get it.</p>
      {!canEdit ? (
        <p>Publication owners and admins can manage the welcome email.</p>
      ) : settings ? (
        <>
        {currentDesign ? (
          <div className={s.settingsDraftRow}>
            <div>
              <strong>{settings.subject || "Welcome email draft"}</strong>
              <p>{welcomeStarter(currentDesign.starter)?.name ?? "Existing message"}</p>
            </div>
            <div className={s.actions}>
              <Button onClick={() => setPreview(currentDesign)}>Preview</Button>
              <Link className={s.button + " " + s.primary} href={welcomeEmailEditorHref(publication.id)}>Edit welcome email</Link>
            </div>
          </div>
        ) : (
          <p className={s.settingsPreferenceNote}>Choose a template below to create your welcome email.</p>
        )}
        <form onSubmit={save}>
          <div className={s.settingsToggleList}>
            <SettingsToggle title="Enable welcome email" description="Send it a few seconds after someone subscribes."
              checked={enabled} disabled={saving || locked}
              onChange={(event) => { setEnabled(event.target.checked); setSaved(false); setError(undefined); }} />
          </div>
          {locked && <p className={s.settingsPreferenceNote}>Save a welcome email first to turn this on.</p>}
          <div className={s.settingsPreferenceActions}>
            {saved && <p role="status" className={s.settingsPreferenceSuccess}>Welcome email saved.</p>}
            {error && <p className={s.settingsError} role="alert">{error.message}</p>}
            <Button type="submit" variant="primary" disabled={saving || enabled === settings.enabled}>
              {saving ? "Saving…" : "Save delivery setting"}
            </Button>
          </div>
        </form>
        </>
      ) : error ? (
        <>
          <p className={s.settingsError} role="alert">{error.message}</p>
          <Button onClick={() => { setError(undefined); setAttempt((value) => value + 1); }}>
            Try again
          </Button>
        </>
      ) : (
        <p role="status">Loading welcome email settings…</p>
      )}
    </Panel>
    {canShowTemplates && (
      <section className={s.panel + " " + s.settingsPanel + " " + s.welcomeTemplateGallery} aria-labelledby={id + "-templates"}>
        <h2 id={id + "-templates"}>Welcome email templates</h2>
        <div className={s.welcomeTemplateGrid}>
          {templates.map((template) => (
            <article className={s.welcomeTemplateCard} key={template.id}>
              <div className={s.welcomeTemplateVisual} aria-hidden="true">
                <div className={s.welcomeTemplateThumbnail}>
                  <EmailTemplateThumbnail name={template.name} html={template.html} />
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
        linkUrl={siteUrl(publication.slug)}
        onClose={() => setPreview(undefined)}
      />
    )}
    </div>
  );
}
