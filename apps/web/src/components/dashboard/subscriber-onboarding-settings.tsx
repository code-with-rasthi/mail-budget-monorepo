"use client";

import { useEffect, useState } from "react";
import { canEditPublication } from "@/dashboard/account";
import type { Publication } from "@/dashboard/model";
import {
  applySubscriberOnboardingTemplate,
  getSubscriberOnboarding,
  setSubscriberOnboarding,
  type SubscriberOnboardingSettings,
} from "@/dashboard/website-api";
import { ApiError } from "@/lib/api";
import { publicationEditorHref } from "@/lib/editor-routes";
import { Badge, Button, Panel } from "./ui";
import { SettingsToggle } from "./settings-toggle";
import s from "./dashboard.module.css";

export function SubscriberOnboardingPanel({ publication }: { publication: Publication }) {
  const canEdit = canEditPublication(publication);
  const { id } = publication;
  const [settings, setSettings] = useState<SubscriberOnboardingSettings>();
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!canEdit) return;
    let active = true;
    getSubscriberOnboarding(id)
      .then((data) => {
        if (active) setSettings(data);
      })
      .catch((problem: Error) => {
        if (active) setError(problem.message);
      });
    return () => {
      active = false;
    };
  }, [id, attempt, canEdit]);

  async function toggle(enabled: boolean) {
    if (!settings || saving) return;
    setSaving(true);
    setError("");
    setMessage(enabled && !settings.page ? "Creating onboarding draft…" : "Saving setting…");
    try {
      const updated = await setSubscriberOnboarding(id, enabled);
      setSettings(updated);
      if (!enabled) setMessage("Subscriber onboarding disabled.");
      else
        setMessage(settings.page ? "Subscriber onboarding enabled." : "Onboarding draft created.");
    } catch (problem) {
      setMessage("");
      setError(problem instanceof Error ? problem.message : "Couldn’t save subscriber onboarding.");
    } finally {
      setSaving(false);
    }
  }

  async function applyTemplate() {
    if (!settings?.page || saving) return;
    setSaving(true);
    setError("");
    setMessage("Applying split image template…");
    try {
      setSettings(await applySubscriberOnboardingTemplate(id, settings.page.version));
      setMessage("Split image template applied. Open the page to preview it.");
    } catch (problem) {
      setMessage("");
      if (problem instanceof ApiError && problem.code === "version_conflict")
        setAttempt((value) => value + 1);
      setError(
        problem instanceof Error ? problem.message : "Couldn’t apply the onboarding template.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={s.settingsStack}>
      <Panel className={s.settingsPanel}>
        <h2>Subscriber onboarding</h2>
        <p>Prepare a short form to learn about new subscribers.</p>
        {!canEdit ? (
          <p>Publication owners and admins can manage subscriber onboarding.</p>
        ) : settings ? (
          <>
            <div className={s.settingsToggleList}>
              <SettingsToggle
                title="Enable subscriber onboarding"
                description={settings.page
                  ? "Show the onboarding form after a new subscriber signs up."
                  : "Creates an editable form with Name and Interests steps."}
                checked={settings.enabled}
                disabled={saving}
                onChange={(event) => void toggle(event.target.checked)}
              />
            </div>
            {message && (
              <p role="status" className={saving ? s.settingsPreferenceNote : s.settingsPreferenceSuccess}>{message}</p>
            )}
          </>
        ) : !error ? (
          <p role="status">Loading subscriber onboarding…</p>
        ) : null}
        {error && <p role="alert" className={s.settingsError}>{error}</p>}
        {canEdit && !settings && error && (
          <Button onClick={() => {
            setError("");
            setAttempt((value) => value + 1);
          }}>Try again</Button>
        )}
      </Panel>
      {settings?.page && (
        <div className={s.settingsOnboardingGrid}>
          <Panel className={s.settingsPanel}>
            <h2>Onboarding page</h2>
            <p>Edit and preview the form in the website editor.</p>
            <div className={s.settingsDraftRow}>
              <div>
                <strong>{settings.page.title}</strong>
                <p>{settings.page.path}</p>
              </div>
              {/* The editor reads the requested page on a full page load. */}
              <a className={s.button + " " + s.primary} href={publicationEditorHref(id, settings.page.id)}>
                Edit onboarding page
              </a>
            </div>
          </Panel>
          <Panel className={s.settingsPanel}>
            <h2>Onboarding templates</h2>
            <div className={s.onboardingTemplate}>
              <div className={s.onboardingThumbnail} aria-hidden="true">
                <span />
                <span><i /><i /><i /></span>
              </div>
              <div>
                <strong>Split image</strong>
                <p>An image and logo beside the form.</p>
              </div>
              {settings.page.template === "split-image" ? (
                <Badge status="Applied" />
              ) : (
                <Button onClick={applyTemplate} disabled={saving}>Apply template</Button>
              )}
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
