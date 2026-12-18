"use client";

import { useEffect, useId, useState } from "react";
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
import { Button, Panel } from "./ui";
import s from "./dashboard.module.css";

export function SubscriberOnboardingPanel({ publication }: { publication: Publication }) {
  const hintId = useId();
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
    <Panel className={s.settingsPanel}>
      <h2>Subscriber onboarding</h2>
      <p>Prepare a short form to learn about new subscribers.</p>
      {!canEdit ? (
        <p>Publication owners and admins can manage subscriber onboarding.</p>
      ) : settings ? (
        <>
          <label className={s.notificationRow}>
            <span>
              <strong>Enable subscriber onboarding</strong>
              <small id={hintId} className={s.settingsHint}>
                {settings.page
                  ? "Edit and preview your form in the website editor."
                  : "Creates an editable website page with Name and Interests steps."}
              </small>
            </span>
            <input
              type="checkbox"
              role="switch"
              className={s.settingsSwitch}
              aria-describedby={hintId}
              aria-label="Enable subscriber onboarding"
              checked={settings.enabled}
              disabled={saving}
              onChange={(event) => {
                void toggle(event.target.checked);
              }}
            />
          </label>
          {settings.page && (
            <>
              <div className={s.settingsDraftRow}>
                <div>
                  <strong>{settings.page.title}</strong>
                  <p className={s.muted}>{settings.page.path}</p>
                </div>
                {/* The editor reads the requested page on a full page load. */}
                <a
                  className={s.button + " " + s.primary}
                  href={publicationEditorHref(id, settings.page.id)}
                >
                  Edit onboarding page
                </a>
              </div>
              <section className={s.onboardingTemplates} aria-label="Onboarding templates">
                <h3>Templates</h3>
                <div className={s.onboardingTemplate}>
                  <div className={s.onboardingThumbnail} aria-hidden="true">
                    <span />
                    <span>
                      <i />
                      <i />
                      <i />
                    </span>
                  </div>
                  <div>
                    <strong>Split image</strong>
                    <p className={s.muted}>An image and logo beside the form.</p>
                  </div>
                  {settings.page.template === "split-image" ? (
                    <span className={s.muted}>Applied</span>
                  ) : (
                    <Button onClick={applyTemplate} disabled={saving}>
                      Apply template
                    </Button>
                  )}
                </div>
              </section>
            </>
          )}
          {message && (
            <p role="status" className={s.muted}>
              {message}
            </p>
          )}
          {error && (
            <p role="alert" className={s.error}>
              {error}
            </p>
          )}
        </>
      ) : error ? (
        <>
          <p role="alert" className={s.error}>
            {error}
          </p>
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
        <p role="status">Loading subscriber onboarding…</p>
      )}
    </Panel>
  );
}
