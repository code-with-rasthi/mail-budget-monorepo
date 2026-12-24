"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { can } from "@/dashboard/access";
import { canEditPublication } from "@/dashboard/account";
import { getEmailSettings, saveEmailSettings, type EmailSettings, type EmailSettingsUpdate } from "@/dashboard/email-settings-api";
import { listEmailTemplates, publicationTemplatesUrl, type EmailTemplateSummary } from "@/dashboard/email-templates-api";
import { selectEmailTemplate } from "@/dashboard/email-template-selection";
import { useWebsiteOverview } from "@/dashboard/website-api";
import { usePosts } from "@/dashboard/posts-api";
import { useDashboard } from "@/dashboard/store";
import { initials, type Publication } from "@/dashboard/model";
import { api } from "@/lib/api";
import { missingReplyAction, replyAddressHint } from "@/lib/reply-address";
import { listSendingDomains, sendTestEmail, type SendingDomains } from "@/lib/email-sending";
import { EmailDocument, type EmailPreviewChoice as Choice, type PreviewSource } from "./email-document";
import { Icon } from "./icon";
import { Badge, Button, Field, Modal, Panel, Tabs } from "./ui";
import s from "./dashboard.module.css";

function TestPreview({ publication, template, canSend, onClose }: {
  publication: Publication;
  canSend: boolean;
  template?: Choice;
  onClose: () => void;
}) {
  const { notify } = useDashboard();
  const { load } = usePosts(publication.id);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const posts = load.state === "ready" ? load.rows.filter((post) => post.post.sendEmail) : [];
  const [choice, setChoice] = useState("");
  const [result, setResult] = useState<PreviewSource>();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (choice) setResult({ postId: choice });
    else if (template) setResult({ template });
  }

  async function sendToMe() {
    setSending(true);
    setError("");
    try {
      const sent = await sendTestEmail(publication.id, choice);
      notify("Test email sent to " + sent.to + ".");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t send the test email.");
      setSending(false);
    }
  }

  return (
    <Modal title="Test email" onClose={onClose} wide={!!result}>
      {result ? (
        <>
          <p className={s.muted}>This is a preview. No email was sent.</p>
          <div className={s.emailTestFrame}>
            <EmailDocument title="Test email preview" source={result} publication={publication} />
          </div>
          <div className={s.formActions}>
            <Button onClick={() => setResult(undefined)}>Back</Button>
            <Button variant="primary" onClick={onClose}>Done</Button>
          </div>
        </>
      ) : (
        <form onSubmit={submit} className={s.emailTestForm}>
          <p>Check how your email looks before readers get it.</p>
          <Field label="Use content from">
            <select value={choice} onChange={(event) => setChoice(event.target.value)}>
              <option value="">{template ? "Default template" : "Choose an email post"}</option>
              {posts.map((post) => <option key={post.id} value={post.id}>{post.title} ({post.status.toLowerCase()})</option>)}
            </select>
          </Field>
          <p className={s.emailNotice}>
            {choice
              ? "“Send to me” emails this post to your own account address only."
              : "Choose a post to email yourself a test. The default template can only be previewed."}
          </p>
          {error && <p className={s.error} role="alert">{error}</p>}
          <div className={s.formActions}>
            <Button onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!choice && !template}>Preview</Button>
            {canSend && (
              <Button variant="primary" onClick={() => void sendToMe()} disabled={!choice || sending}>
                {sending ? "Sending…" : "Send to me"}
              </Button>
            )}
          </div>
        </form>
      )}
    </Modal>
  );
}

export function EmailScreen() {
  const { publication } = useDashboard();
  return <PublicationEmail key={publication.id} publication={publication} />;
}

function PublicationEmail({ publication }: { publication: Publication }) {
  const { notify } = useDashboard();
  const website = useWebsiteOverview(publication.id).load;
  const canEdit = canEditPublication(publication);
  const canEditTemplates = publication.permissions?.includes("templates.edit") ?? true;
  const [tab, setTab] = useState("sender");
  const [device, setDevice] = useState<"desktop" | "mobile">("mobile");
  const [saved, setSaved] = useState<EmailSettings>();
  const [draft, setDraft] = useState<EmailSettings>();
  const [sending, setSending] = useState<SendingDomains>();
  const [choices, setChoices] = useState<Choice[]>();
  const [templateError, setTemplateError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [openingDesign, setOpeningDesign] = useState(false);
  const [test, setTest] = useState(false);
  const [preview, setPreview] = useState<Choice>();
  const templateGrid = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const templateNotice = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    getEmailSettings(publication.id)
      .then((value) => { if (active) { setSaved(value); setDraft(value); } })
      .catch((error: Error) => { if (active) setLoadError(error.message); });
    return () => { active = false; };
  }, [attempt, publication.id]);

  // Links from a post end in #reply-to-email, but the field only exists once settings load.
  const loaded = !!saved;
  useEffect(() => {
    if (loaded && window.location.hash === "#reply-to-email") document.getElementById("reply-to-email")?.focus();
  }, [loaded]);

  useEffect(() => {
    let active = true;
    listSendingDomains(publication.id)
      .then((value) => { if (active) setSending(value); })
      .catch(() => {}); // the sender fields then say it couldn't be loaded
    return () => { active = false; };
  }, [publication.id]);

  useEffect(() => {
    let active = true;
    listEmailTemplates(publication.id)
      .then(({ catalog, mine }) => {
        if (active) setChoices([
          ...catalog.map((template) => ({ ...template, owned: false })),
          ...mine.map((template) => ({ ...template, owned: true })),
        ]);
      })
      .catch((error: Error) => { if (active) setTemplateError(error.message); });
    return () => { active = false; };
  }, [publication.id]);

  useLayoutEffect(() => {
    const grid = templateGrid.current;
    if (!grid) return;

    function fitFirstRow() {
      if (!grid) return;
      const gridTop = grid.getBoundingClientRect().top + window.scrollY;
      grid.style.setProperty("--email-template-row-budget", `${Math.floor(window.innerHeight - gridTop - 16)}px`);
    }

    fitFirstRow();
    const observer = new ResizeObserver(fitFirstRow);
    for (const element of [grid.closest("main")?.previousElementSibling, toolbar.current, templateNotice.current]) {
      if (element) observer.observe(element);
    }
    window.addEventListener("resize", fitFirstRow);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fitFirstRow);
    };
  }, [tab, saveError, choices?.length]);

  if (!draft || !saved) return (
    <Panel className={s.emailSettingsCard}>
      {loadError ? (
        <>
          <p className={s.error} role="alert">{loadError}</p>
          <Button onClick={() => { setLoadError(""); setAttempt((count) => count + 1); }}>Try again</Button>
        </>
      ) : <p role="status">Loading email settings…</p>}
    </Panel>
  );

  const { selected: selectedTemplate } = selectEmailTemplate(
    choices ?? [],
    draft.defaultTemplateId,
    website.state === "ready" ? website.value?.template?.catalogKey : undefined,
  );
  const senderDirty = draft.fromName.trim() !== saved.fromName ||
    draft.replyToEmail !== saved.replyToEmail || draft.trackOpens !== saved.trackOpens ||
    draft.trackClicks !== saved.trackClicks || draft.showReadOnline !== saved.showReadOnline ||
    draft.paywallPreview !== saved.paywallPreview;
  const noReplyTo = !draft.replyToEmail?.trim();
  const isSender = tab === "sender";
  const dirty = isSender ? senderDirty : draft.defaultTemplateId !== saved.defaultTemplateId;
  const formId = "publication-email-settings";
  const mailingAddress = publication.mailingAddress?.replace(/\r?\n/g, ", ");

  function update(values: EmailSettingsUpdate) {
    setDraft((current) => current && { ...current, ...values });
  }

  async function editDesign(choice: Choice) {
    if (!canEditTemplates || openingDesign || saving) return;
    setOpeningDesign(true);
    setSaveError("");
    try {
      const existing = choice.owned ? choice : choices?.find((item) =>
        item.owned && item.source?.templateId === choice.id,
      );
      const template = existing ?? await api<EmailTemplateSummary>(publicationTemplatesUrl(publication.id), {
        method: "POST",
        body: { fromTemplateId: choice.id },
      });
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- the editor reads its template from the URL on page load
      window.location.assign("/content?" + new URLSearchParams({
        publication: publication.id,
        template: template.id,
      }));
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Couldn’t open the template design.");
      setOpeningDesign(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !saved || saving || openingDesign || !canEdit || !dirty) return;
    const replyToEmail = draft.replyToEmail?.trim() || null;
    const updateValues: EmailSettingsUpdate = isSender ? {
      ...(draft.fromName.trim() !== saved.fromName && { fromName: draft.fromName.trim() }),
      ...(replyToEmail !== saved.replyToEmail && { replyToEmail }),
      ...(draft.trackOpens !== saved.trackOpens && { trackOpens: draft.trackOpens }),
      ...(draft.trackClicks !== saved.trackClicks && { trackClicks: draft.trackClicks }),
      ...(draft.showReadOnline !== saved.showReadOnline && { showReadOnline: draft.showReadOnline }),
      ...(draft.paywallPreview !== saved.paywallPreview && { paywallPreview: draft.paywallPreview }),
    } : { defaultTemplateId: draft.defaultTemplateId };
    setSaving(true);
    setSaveError("");
    try {
      const next = await saveEmailSettings(publication.id, updateValues);
      setSaved(next);
      setDraft((current) => current && ({
        ...next,
        ...(isSender ? { defaultTemplateId: current.defaultTemplateId } : {
          fromName: current.fromName, replyToEmail: current.replyToEmail,
          trackOpens: current.trackOpens, trackClicks: current.trackClicks,
          showReadOnline: current.showReadOnline, paywallPreview: current.paywallPreview,
        }),
      }));
      notify(isSender ? "Sender settings saved." : "Default email template saved.");
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Couldn’t save email settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className={s.emailToolbar} ref={toolbar}>
        <Tabs value={tab} onChange={(value) => { if (!saving && !openingDesign) setTab(value); }} items={[
          { value: "sender", label: "Sender" },
          { value: "template", label: "Default template" },
        ]} />
        <div className={s.actions}>
          <Button onClick={() => setTest(true)}>Test email</Button>
          {canEdit && (
            <Button type="submit" form={formId} variant="primary" disabled={saving || openingDesign || !dirty}>
              {saving ? "Saving…" : "Save changes"}
            </Button>
          )}
        </div>
      </div>
      {saveError && <p className={s.error} role="alert">{saveError}</p>}
      <form id={formId} onSubmit={save}>
        {isSender ? (
          <>
            {sending && (!sending.available || (sending.domain && !sending.sender.own)) && (
              <div className={s.emailAttention}>
                <div>
                  <strong>{sending.available ? "Your sending domain isn’t verified yet" : "Email sending isn’t configured on this server"}</strong>
                  <p>{sending.available
                    ? `Until it is, newsletters come from ${sending.sender.address}.`
                    : "Publishing a post won’t email subscribers."}</p>
                </div>
                {can(publication, "domains.manage") && (
                  <Link href="/dashboard/domains" className={`${s.button} ${s.secondary}`}>
                    View domains
                  </Link>
                )}
              </div>
            )}
            <div className={s.emailSenderGrid}>
              <div className={s.emailSenderFields}>
                <Panel className={s.emailSettingsCard}>
                  <header>
                    <div><h2>Sender details</h2><p>What readers see in their inbox.</p></div>
                    {sending?.available && (
                      <Badge status="Published">{sending.sender.own ? "Your own domain" : "Free address"}</Badge>
                    )}
                  </header>
                  <div className={s.fieldRow}>
                    <Field label="Sender name">
                      <input value={draft.fromName} maxLength={100} required disabled={!canEdit || saving}
                        onChange={(event) => update({ fromName: event.target.value })} />
                    </Field>
                    <Field label="Sender email">
                      <input value={sending?.sender.address ?? ""} placeholder="Unavailable" readOnly />
                    </Field>
                    <Field label="Reply-to email" hint={noReplyTo ? undefined : replyAddressHint}>
                      <input id="reply-to-email" type="email" aria-describedby={noReplyTo ? "reply-to-warning" : undefined} value={draft.replyToEmail ?? ""} placeholder="name@example.com" maxLength={254}
                        disabled={!canEdit || saving} onChange={(event) => update({ replyToEmail: event.target.value || null })} />
                    </Field>
                    <Field label="Sending domain">
                      <input value={sending?.sender.address.split("@").at(-1) ?? ""} placeholder="Unavailable" readOnly />
                    </Field>
                  </div>
                  {noReplyTo && (
                    <div id="reply-to-warning" className={`${s.emailAttention} ${s.replyWarning}`} role="status">
                      <div>
                        <strong>Subscribers’ replies may be lost</strong>
                        <p>Without a reply-to email, replies go to your sender email, which may not have an inbox. {missingReplyAction}</p>
                      </div>
                    </div>
                  )}
                </Panel>
                <Panel className={s.emailSettingsCard}>
                  <header><div><h2>Email preferences</h2><p>Defaults for the newsletters you send.</p></div></header>
                  {[
                    { label: "Track opens and clicks", hint: "Count who opens your emails and clicks their links.",
                      checked: draft.trackOpens && draft.trackClicks, set: (checked: boolean) => update({ trackOpens: checked, trackClicks: checked }) },
                    { label: "Read online link", hint: "Let readers open the email on your website.",
                      checked: draft.showReadOnline, set: (checked: boolean) => update({ showReadOnline: checked }) },
                    { label: "Paywall preview", hint: "Show free readers a short preview of paid posts.",
                      checked: draft.paywallPreview, set: (checked: boolean) => update({ paywallPreview: checked }) },
                  ].map((preference) => (
                    <label key={preference.label} className={`${s.notificationRow} ${s.emailPreference}`}>
                      <span><strong>{preference.label}</strong><small>{preference.hint}</small></span>
                      <input type="checkbox" role="switch" className={s.settingsSwitch} aria-label={preference.label}
                        disabled={!canEdit || saving} checked={preference.checked}
                        onChange={(event) => preference.set(event.target.checked)} />
                    </label>
                  ))}
                </Panel>
                <Panel className={s.emailSettingsCard}>
                  <header><div><h2>Footer and compliance</h2><p>An unsubscribe link is included in the email footer.</p></div></header>
                  {canEdit ? (
                    <div className={s.field}>
                      <span>Mailing address</span>
                      <Link
                        className={s.emailAddressField}
                        href="/dashboard/settings#mailing-address"
                        data-empty={!mailingAddress}
                      >
                        <span className={s.srOnly}>Edit mailing address. </span>
                        {mailingAddress || "No mailing address saved"}
                      </Link>
                    </div>
                  ) : (
                    <Field label="Mailing address">
                      <input value={mailingAddress ?? ""} placeholder="No mailing address saved" readOnly />
                    </Field>
                  )}
                </Panel>
              </div>
              <Panel className={s.emailSettingsCard}>
                <header>
                  <div><h2>Inbox preview</h2><p>Updates as you edit.</p></div>
                  <div className={s.emailDevices} role="group" aria-label="Preview device">
                    <Button onClick={() => setDevice("desktop")} aria-pressed={device === "desktop"}>Desktop</Button>
                    <Button onClick={() => setDevice("mobile")} aria-pressed={device === "mobile"}>Mobile</Button>
                  </div>
                </header>
                <div className={s.emailInboxHeader}>
                  <span aria-hidden="true">{initials(draft.fromName) || initials(publication.name)}</span>
                  <div><strong>{draft.fromName || publication.name}</strong><p>{selectedTemplate?.name ?? "Newsletter preview"}</p></div>
                </div>
                <div className={s.emailInboxFrame} data-device={device}>
                  {selectedTemplate ? (
                    <EmailDocument key={selectedTemplate.id} title="Inbox preview" source={{ template: selectedTemplate }} publication={publication} />
                  ) : <p className={s.emailPreviewMessage}>{templateError || (choices ? "Choose a template to see its preview." : "Loading templates…")}</p>}
                </div>
              </Panel>
            </div>
          </>
        ) : (
          <>
            <div className={s.emailNotice} ref={templateNotice}>
              <p><Icon name="info" size={16} /> New posts start from the template you choose here. You can still change it for any post.</p>
              <Link className={s.emailTextLink} href="/dashboard/email-templates">Browse all templates <Icon name="arrow" size={14} /></Link>
            </div>
            {!choices?.length && (
              <p className={s.emailPreviewMessage} role={templateError ? "alert" : "status"}>
                {templateError || (choices ? "No email templates are available." : "Loading templates…")}
              </p>
            )}
            <div className={s.emailTemplateGrid} ref={templateGrid}>
              {choices?.map((choice) => {
                const selected = selectedTemplate?.id === choice.id;
                return (
                  <article key={choice.id} className={s.emailTemplateCard} data-selected={selected || undefined}>
                    <div className={s.emailTemplateVisual}>
                      <EmailDocument title={choice.name + " template"} source={{ template: choice }} publication={publication} cardPreview />
                    </div>
                    <div className={s.emailTemplateInfo}>
                      <div className={s.emailTemplateHeading}>
                        <div>
                          <h2>{choice.name}</h2>
                          {choice.description && <p>{choice.description}</p>}
                          {selected && <span className={s.srOnly}>Default template</span>}
                        </div>
                        <span className={s.emailTemplateIndicator} aria-hidden="true" />
                      </div>
                      <div className={s.emailTemplateActions}>
                        {selected && canEditTemplates ? (
                          <Button variant="soft" onClick={() => void editDesign(choice)} disabled={openingDesign || saving}>
                            {openingDesign ? "Opening…" : "Edit design"}
                          </Button>
                        ) : !selected && canEdit && (
                          <Button disabled={saving || openingDesign} onClick={() => update({ defaultTemplateId: choice.id })}>Use as default</Button>
                        )}
                        <Button onClick={() => setPreview(choice)}>Preview</Button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </form>
      {test && <TestPreview publication={publication} template={selectedTemplate}
        canSend={!!sending?.available && (publication.permissions?.includes("posts.edit") ?? true)} onClose={() => setTest(false)} />}
      {preview && (
        <Modal title={preview.name + " preview"} onClose={() => setPreview(undefined)} wide>
          <div className={s.emailTestFrame}>
            <EmailDocument key={preview.id} title={preview.name + " email preview"} source={{ template: preview }} publication={publication} />
          </div>
        </Modal>
      )}
    </>
  );
}
