"use client";
import { useEffect, useRef, useState } from "react";
import { canEditPublication, toPublication, useAccount } from "@/dashboard/account";
import { useDashboard } from "@/dashboard/store";
import { type Publication } from "@/dashboard/model";
import { api, type ApiError } from "@/lib/api";
import { CATEGORIES, siteUrl, type ApiPublication, type MailingAddress } from "@/lib/publication";
import { imageProblem, uploadImage } from "@/lib/upload";
import { SubscriberOnboardingPanel } from "./subscriber-onboarding-settings";
import { SettingsToggle } from "./settings-toggle";
import { WelcomeEmailSettings } from "./welcome-email-settings";
import { TeamSettings } from "./team-settings";
import { Badge, Button, Field, Modal, Panel, Tabs } from "./ui";
import s from "./dashboard.module.css";
/** Merges a publication the API returned into the dashboard state. */
function useApplyPublication() {
  const { setState } = useDashboard();
  const { me } = useAccount();
  return (updated: ApiPublication) =>
    setState((st) => ({
      ...st,
      publications: st.publications.map((p) =>
        p.id === updated.id ? toPublication(updated, me, p) : p,
      ),
    }));
}

/** The uploaded logo, or the publication's initials. */
function PublicationMark({ publication }: { publication: Publication }) {
  return (
    <span className={s.publicationAvatar}>
      {publication.logoUrl ? (
        // Cloudinary URLs; next/image would need the host configured.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={publication.logoUrl} alt="" />
      ) : (
        publication.logo
      )}
    </span>
  );
}

function ReadOnlyNote({ publication }: { publication: Publication }) {
  return (
    <p className={s.info}>
      Only owners and admins can change these settings. You’re{" "}
      {publication.role === "Editor" ? "an" : "a"} {publication.role?.toLowerCase()} here.
    </p>
  );
}

const tabs = [
  { value: "general", label: "General" },
  { value: "team", label: "Team" },
  { value: "billing", label: "Plan & billing" },
  { value: "payments", label: "Payments" },
  { value: "notifications", label: "Notifications" },
  { value: "welcome-email", label: "Welcome email" },
  { value: "subscriber-onboarding", label: "Subscriber onboarding" },
];

function SettingsToolbar({ tab, onTab, children }: {
  tab: string;
  onTab: (tab: string) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className={s.settingsToolbar}>
      <Tabs items={tabs} value={tab} onChange={onTab} label="Publication settings" />
      {children}
    </div>
  );
}

const timeZones = ["UTC", ...Intl.supportedValuesOf("timeZone")];

function settingsValues(publication: Publication) {
  return {
    name: publication.name,
    description: publication.description,
    slug: publication.slug,
    category: publication.category ?? "",
    timezone: publication.timezone ?? "UTC",
    sender: publication.sender,
    replyTo: publication.replyTo,
  };
}

function GeneralSettings({ onTab }: { onTab: (tab: string) => void }) {
  const { publication, setState, notify, record } = useDashboard();
  const apply = useApplyPublication();
  const editable = canEditPublication(publication);
  const saved = settingsValues(publication);
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState<ApiError>();
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const dirty = Object.keys(saved).some((key) => draft[key as keyof typeof saved] !== saved[key as keyof typeof saved]);
  const nameError = !draft.name.trim() ? "Your publication needs a name." : error?.field("name");
  const slugError = error?.field("slug");
  const timezoneError = error?.field("timezone");

  function change(key: keyof typeof saved, value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
    setError(undefined);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || !dirty || nameError || busy) return;
    const { sender, replyTo, ...details } = draft;
    setBusy(true);
    setError(undefined);
    try {
      const updated = await api<ApiPublication>("/publications/" + publication.id, {
        method: "PATCH",
        body: {
          ...details,
          name: details.name.trim(),
          description: details.description.trim() || null,
          slug: details.slug.trim().toLowerCase(),
          category: details.category || null,
        },
      });
      apply(updated);
      const replyAddress = replyTo.trim().toLowerCase();
      const senderName = sender.trim() || publication.sender;
      setState((current) => ({
        ...current,
        publications: current.publications.map((item) =>
          item.id === publication.id ? { ...item, sender: senderName, replyTo: replyAddress } : item,
        ),
      }));
      setDraft({
        name: updated.name,
        description: updated.description ?? "",
        slug: updated.slug,
        category: updated.category ?? "",
        timezone: updated.timezone ?? "UTC",
        sender: senderName,
        replyTo: replyAddress,
      });
      record("Updated the publication details.");
      notify("Publication details saved.");
    } catch (problem) {
      setError(problem as ApiError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <SettingsToolbar tab="general" onTab={onTab}>
        {editable && (
          <div className={s.actions}>
            {dirty && <Button disabled={busy} onClick={() => { setDraft(saved); setError(undefined); }}>Discard</Button>}
            <Button form="publication-details" type="submit" variant="primary" disabled={!dirty || !!nameError || busy}>
              {busy ? "Saving…" : "Save changes"}
            </Button>
          </div>
        )}
      </SettingsToolbar>
      {dirty && (
        <div className={s.settingsUnsaved} role="status">
          <strong>You have unsaved changes</strong>
          {nameError && <p>Enter a publication name to save.</p>}
        </div>
      )}
      <div className={s.settingsGeneralGrid}>
        <div className={s.settingsStack}>
          <Panel className={s.settingsPanel}>
            <h2>Publication details</h2>
            <p>Shown on your website and in your emails.</p>
            {!editable && <ReadOnlyNote publication={publication} />}
            <form id="publication-details" onSubmit={save}>
              <fieldset className={s.plainFieldset + " " + s.fieldStack} disabled={!editable || busy}>
                <Field label="Publication name" error={nameError}>
                  <input required maxLength={100} value={draft.name} placeholder="Enter a name"
                    aria-invalid={!!nameError || undefined} onChange={(event) => change("name", event.target.value)} />
                </Field>
                <Field label="Description" error={error?.field("description")}>
                  <textarea maxLength={500} value={draft.description} onChange={(event) => change("description", event.target.value)} />
                </Field>
                <div className={s.fieldRow}>
                  <Field label="Category" error={error?.field("category")}>
                    <select value={draft.category} onChange={(event) => change("category", event.target.value)}>
                      <option value="">No category</option>
                      {CATEGORIES.map((category) => <option key={category}>{category}</option>)}
                      {draft.category && !CATEGORIES.includes(draft.category) && <option>{draft.category}</option>}
                    </select>
                  </Field>
                  <Field label="Time zone" error={timezoneError}>
                    <select value={draft.timezone} aria-invalid={!!timezoneError || undefined}
                      onChange={(event) => change("timezone", event.target.value)}>
                      {!timeZones.includes(draft.timezone) && <option>{draft.timezone}</option>}
                      {timeZones.map((zone) => <option key={zone}>{zone}</option>)}
                    </select>
                  </Field>
                </div>
                <details className={s.settingsAdvanced} open={slugError ? true : undefined}
                  onInvalid={(event) => { event.currentTarget.open = true; }}>
                  <summary>Website address and sender details</summary>
                  <div className={s.fieldStack}>
                    <Field label="Website address" error={slugError}
                      hint={new URL(siteUrl(publication.slug)).host + " · Changing the address breaks old links."}>
                      <input required minLength={3} maxLength={40} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={draft.slug}
                        aria-invalid={!!slugError || undefined} onChange={(event) => change("slug", event.target.value.toLowerCase())} />
                    </Field>
                    <div className={s.fieldRow}>
                      <Field label="Email sender name" hint="Dashboard preview value.">
                        <input maxLength={100} value={draft.sender} onChange={(event) => change("sender", event.target.value)} />
                      </Field>
                      <Field label="Reply-to address" hint="Dashboard preview value.">
                        <input type="email" maxLength={200} value={draft.replyTo} onChange={(event) => change("replyTo", event.target.value)} />
                      </Field>
                    </div>
                  </div>
                </details>
                {error && <p className={s.settingsError} role="alert">{error.message}</p>}
              </fieldset>
            </form>
          </Panel>
          {(publication.permissions?.includes("publication.delete") ?? publication.role === "Owner") && (
            <Panel className={s.settingsDelete}>
              <div>
                <h2>Delete publication</h2>
                <p>Removes this publication and takes its website, posts and subscriber list out of service.</p>
              </div>
              <Button variant="danger" disabled={busy} onClick={() => setDeleting(true)}>Delete publication</Button>
            </Panel>
          )}
          <MailingAddressSettings />
        </div>
        <BrandingSettings />
      </div>
      {deleting && <DeletePublication publication={publication} onClose={() => setDeleting(false)} />}
    </>
  );
}

function DeletePublication({ publication, onClose }: { publication: Publication; onClose: () => void }) {
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function remove(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || confirmation !== publication.slug) return;
    setBusy(true);
    setError("");
    try {
      await api("/publications/" + publication.id, { method: "DELETE" });
      window.location.replace("/dashboard/publications");
    } catch (problem) {
      setError((problem as ApiError).message);
      setBusy(false);
    }
  }
  return (
    <Modal title="Delete publication?" onClose={() => { if (!busy) onClose(); }}>
      <form onSubmit={remove}>
        <p className={s.settingsDialogText}>This will remove {publication.name} from your workspace and take its website offline.</p>
        <Field label={"Type " + publication.slug + " to confirm"}>
          <input value={confirmation} autoComplete="off" spellCheck={false} disabled={busy}
            onChange={(event) => setConfirmation(event.target.value)} />
        </Field>
        {error && <p className={s.settingsError} role="alert">{error}</p>}
        <div className={s.formActions}>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="danger" disabled={busy || confirmation !== publication.slug}>
            {busy ? "Deleting…" : "Delete publication"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

const addressFields = [
  { key: "street", label: "Street address", autoComplete: "street-address", maxLength: 160 },
  { key: "city", label: "City", autoComplete: "address-level2", maxLength: 80 },
  { key: "region", label: "State or region", autoComplete: "address-level1", maxLength: 80 },
  { key: "postalCode", label: "Postal code", autoComplete: "postal-code", maxLength: 32 },
  { key: "country", label: "Country", autoComplete: "country-name", maxLength: 80 },
] as const;
const blankAddress: MailingAddress = { street: "", city: "", region: "", postalCode: "", country: "" };

function MailingAddressSettings() {
  const { publication, notify } = useDashboard();
  const apply = useApplyPublication();
  const editable = canEditPublication(publication);
  const heading = useRef<HTMLHeadingElement>(null);
  const saved = publication.mailingAddressFields ?? blankAddress;
  const [address, setAddress] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const changed = addressFields.some(({ key }) => address[key] !== saved[key]);
  const hasAddress = addressFields.some(({ key }) => address[key].trim());

  useEffect(() => {
    if (window.location.hash === "#mailing-address") heading.current?.scrollIntoView();
  }, []);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changed || busy) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api<ApiPublication>("/publications/" + publication.id + "/mailing-address", {
        method: "PUT",
        body: { address: hasAddress ? address : null },
      });
      apply(updated);
      setAddress(updated.mailingAddressFields ?? blankAddress);
      notify("Mailing address saved.");
    } catch (reason) {
      setError(reason as ApiError);
    } finally {
      setBusy(false);
    }
  }

  function field({ key, label, autoComplete, maxLength }: (typeof addressFields)[number]) {
    const message = error?.field("address." + key);
    return (
      <Field key={key} label={label} error={message}>
        <input
          name={key}
          value={address[key]}
          autoComplete={autoComplete}
          required={hasAddress}
          maxLength={maxLength}
          aria-invalid={!!message || undefined}
          onChange={(event) => setAddress({ ...address, [key]: event.target.value })}
        />
      </Field>
    );
  }

  return (
    <Panel className={s.settingsPanel}>
      <h2 id="mailing-address" ref={heading}>Mailing address</h2>
      <p>This address appears in the footer of your publication’s emails.</p>
      {publication.mailingAddress && !publication.mailingAddressFields && (
        <p className={s.info}>The current mailing address is {publication.mailingAddress}</p>
      )}
      <form onSubmit={save}>
        <fieldset className={s.plainFieldset + " " + s.fieldStack} disabled={!editable || busy}>
          {field(addressFields[0])}
          <div className={s.fieldRow}>{addressFields.slice(1, 3).map(field)}</div>
          <div className={s.fieldRow}>{addressFields.slice(3).map(field)}</div>
          {error && <p className={s.settingsError} role="alert">{error.message}</p>}
          {editable && (
            <div className={s.formActions}>
              <Button type="button" disabled={!changed} onClick={() => { setAddress(saved); setError(null); }}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={!changed}>
                {busy ? "Saving…" : "Save address"}
              </Button>
            </div>
          )}
        </fieldset>
      </form>
    </Panel>
  );
}

function BrandingSettings() {
  const { publication, notify } = useDashboard();
  const apply = useApplyPublication();
  const editable = canEditPublication(publication);
  const input = useRef<HTMLInputElement>(null);
  // undefined: keep the saved logo; null: remove it; a File: upload it on save.
  const [logo, setLogo] = useState<File | null | undefined>(undefined);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  const shown =
    logo === undefined ? publication.logoUrl : logo === null ? undefined : (preview ?? undefined);
  const changed = logo !== undefined;

  function choose(file: File | undefined) {
    if (input.current) input.current.value = "";
    if (!file) return;
    const problem = imageProblem(file);
    setError(problem ?? "");
    if (problem) return;
    setLogo(file);
    setPreview(URL.createObjectURL(file));
  }

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const logoAssetId = logo ? (await uploadImage(publication.id, logo)).id : null;
      const body = { logoAssetId };
      apply(
        await api<ApiPublication>("/publications/" + publication.id, { method: "PATCH", body }),
      );
      setLogo(undefined);
      setPreview(null);
      notify(logoAssetId ? "Logo saved." : "Logo removed.");
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel className={s.settingsPanel + " " + s.settingsLogo}>
      <h2>Logo</h2>
      <p>PNG, JPG, WebP or GIF up to 5 MB. A square image works best.</p>
      {!editable && <ReadOnlyNote publication={publication} />}
      <form onSubmit={save}>
        <fieldset className={s.plainFieldset} disabled={!editable || busy}>
          <div className={s.brandingPreview}>
            <PublicationMark publication={{ ...publication, logoUrl: shown }} />
          </div>
          {editable && (
            <div className={s.logoActions}>
              <Button variant="soft" onClick={() => input.current?.click()}>
                {shown ? "Change logo" : "Upload logo"}
              </Button>
              {shown && (
                <Button
                  onClick={() => {
                    setLogo(publication.logoUrl ? null : undefined);
                    setPreview(null);
                  }}
                >
                  Remove logo
                </Button>
              )}
              {logo !== undefined && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setLogo(undefined);
                    setPreview(null);
                  }}
                >
                  Undo
                </Button>
              )}
              <input
                ref={input}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                hidden
                aria-label="Publication logo"
                onChange={(e) => choose(e.target.files?.[0])}
              />
            </div>
          )}
          {logo && <p className={s.settingsDialogText}>{logo.name}</p>}
          {error && (
            <p className={s.settingsError} role="alert">
              {error}
            </p>
          )}
          {editable && (
            <div className={s.formActions}>
              <Button type="submit" variant="primary" disabled={!changed}>
                {busy ? (logo ? "Uploading…" : "Saving…") : "Save logo"}
              </Button>
            </div>
          )}
        </fieldset>
      </form>
    </Panel>
  );
}
function NotificationPreferences() {
  const { publication, setState, notify } = useDashboard();
  const [notifications, setNotifications] = useState(publication.notifications);
  const [weeklyReport, setWeeklyReport] = useState(publication.weeklyReport);
  const changed = notifications !== publication.notifications || weeklyReport !== publication.weeklyReport;
  return (
    <Panel className={s.settingsPanel}>
      <h2>Notifications</h2>
      <p>Choose your notification preferences for this dashboard session.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!changed) return;
          setState((st) => ({
            ...st,
            publications: st.publications.map((p) =>
              p.id === publication.id
                ? {
                    ...p,
                    notifications,
                    weeklyReport,
                  }
                : p,
            ),
          }));
          notify("Notification preferences saved for this dashboard session.");
        }}
      >
        <div className={s.settingsToggleList}>
          <SettingsToggle title="Publication activity" description="Updates when your team adds or changes a story."
            checked={notifications} onChange={(event) => setNotifications(event.target.checked)} />
          <SettingsToggle title="Weekly performance report" description="A look at your audience and stories from the past week."
            checked={weeklyReport} onChange={(event) => setWeeklyReport(event.target.checked)} />
        </div>
        <div className={s.settingsPreferenceActions}>
          <Button type="submit" variant="primary" disabled={!changed}>Save preferences</Button>
        </div>
      </form>
    </Panel>
  );
}

function BillingSettings() {
  return (
    <div className={s.settingsStack}>
      <div className={s.settingsPriceGrid}>
        {["Free", "Grow", "Scale"].map((plan) => (
          <Panel className={s.settingsPanel} key={plan}>
            <h2>{plan}</h2>
            <p>Plans are unavailable while billing is disconnected.</p>
          </Panel>
        ))}
      </div>
      <div className={s.settingsPaymentsGrid}>
        <Panel className={s.settingsPanel}>
          <h2>Payment method</h2>
          <p>Billing is unavailable for this workspace.</p>
        </Panel>
        <Panel className={s.settingsPanel}>
          <h2>Invoices</h2>
          <p>Invoices will appear here when workspace billing is available.</p>
        </Panel>
      </div>
    </div>
  );
}

function PaymentsSettings() {
  const [currency, setCurrency] = useState("USD");
  const [monthly, setMonthly] = useState("");
  const [annual, setAnnual] = useState("");
  const format = new Intl.NumberFormat(undefined, { style: "currency", currency });
  function price(value: string) {
    return value && Number.isFinite(Number(value)) && Number(value) >= 0
      ? format.format(Number(value))
      : "—";
  }
  return (
    <div className={s.settingsPaymentsGrid}>
      <Panel className={s.settingsPanel}>
        <div className={s.settingsSectionHeading}>
          <h2>Connect payments</h2>
          <Badge status="Not connected" />
        </div>
        <p>Stripe connection is unavailable. Readers can’t be charged through this workspace.</p>
      </Panel>
      <Panel className={s.settingsPanel}>
        <h2>Preview subscription prices</h2>
        <p>See how prices would appear to readers. Preview values are temporary.</p>
        <div className={s.settingsPriceGrid}>
          <Field label="Monthly price">
            <input type="number" min={0} step="0.01" placeholder="0.00" value={monthly} onChange={(event) => setMonthly(event.target.value)} />
          </Field>
          <Field label="Annual price">
            <input type="number" min={0} step="0.01" placeholder="0.00" value={annual} onChange={(event) => setAnnual(event.target.value)} />
          </Field>
          <Field label="Currency">
            <select value={currency} onChange={(event) => setCurrency(event.target.value)}>
              {["USD", "EUR", "GBP"].map((code) => <option key={code}>{code}</option>)}
            </select>
          </Field>
        </div>
        <h3 className={s.settingsPreviewHeading}>What readers would see</h3>
        <dl className={s.settingsPriceGrid + " " + s.settingsPrices}>
          <div><dt>Free</dt><dd>{format.format(0)}</dd></div>
          <div><dt>Monthly</dt><dd>{price(monthly)}</dd></div>
          <div><dt>Annual</dt><dd>{price(annual)}</dd></div>
        </dl>
      </Panel>
    </div>
  );
}

export function SettingsScreen({ initialTab = "general" }: { initialTab?: string }) {
  const { publication } = useDashboard();
  const [tab, setTab] = useState(
    tabs.some(({ value }) => value === initialTab) ? initialTab : "general",
  );
  if (tab === "general") return <GeneralSettings key={publication.id} onTab={setTab} />;

  return (
    <>
      <SettingsToolbar tab={tab} onTab={setTab} />
      {tab === "team" && <TeamSettings key={publication.id} />}
      {tab === "billing" && <BillingSettings />}
      {tab === "payments" && <PaymentsSettings key={publication.id} />}
      {tab === "notifications" && <NotificationPreferences key={publication.id} />}
      {tab === "subscriber-onboarding" && <SubscriberOnboardingPanel key={publication.id} publication={publication} />}
      {tab === "welcome-email" && <WelcomeEmailSettings key={publication.id} publication={publication} />}
    </>
  );
}
