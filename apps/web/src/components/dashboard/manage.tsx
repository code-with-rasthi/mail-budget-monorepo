"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { canEditPublication, toPublication, useAccount } from "@/dashboard/account";
import { useDashboard } from "@/dashboard/store";
import { DEFAULT_EMAIL_TEMPLATE_ID } from "@/dashboard/data";
import { initials, makeId, type Domain, type Member, type Publication } from "@/dashboard/model";
import { api, type ApiError } from "@/lib/api";
import { publicationPostsHref } from "@/lib/editor-routes";
import { CATEGORIES, SITE_DOMAIN, slugify, type ApiPublication, type MailingAddress } from "@/lib/publication";
import { imageProblem, uploadImage } from "@/lib/upload";
import { Icon } from "./icon";
import { SubscriberOnboardingPanel } from "./subscriber-onboarding-settings";
import { WelcomeEmailSettings } from "./welcome-email-settings";
import { Badge, Button, DemoNote, Empty, Field, Modal, PageIntro, Panel, Search } from "./ui";
import s from "./dashboard.module.css";
export function DomainsScreen() {
  const { publication, domains, setState, notify, record } = useDashboard();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Domain | null>(null);
  const [error, setError] = useState("");
  function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("domain")).trim().toLowerCase();
    if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(name))
      return setError(
        "Enter a domain such as journal.example.com, without a protocol, port or path.",
      );
    if (domains.some((d) => d.name === name))
      return setError("This domain is already in your demo publication.");
    setState((st) => ({
      ...st,
      domains: [
        ...st.domains,
        { id: makeId("domain"), publicationId: publication.id, name, status: "Pending" },
      ],
    }));
    record("Added " + name + " as a demo domain.");
    notify("Domain added locally. No DNS or hosting changes were made.");
    setAdding(false);
  }
  return (
    <>
      <PageIntro description="Give your publication an address that feels like home.">
        <Button
          variant="primary"
          onClick={() => {
            setError("");
            setAdding(true);
          }}
        >
          <Icon name="plus" size={15} />
          Add demo domain
        </Button>
      </PageIntro>
      <Panel className={s.domainCard}>
        <span className={s.softIcon}>
          <Icon name="globe" size={21} />
        </span>
        <div>
          <h3>{publication.slug}.budgetly.example</h3>
          <p>Reserved sample publication address · No live hosting</p>
        </div>
        <Badge status="Preview">Demo address</Badge>
      </Panel>
      {domains.map((d) => (
        <Panel key={d.id} className={s.domainCard}>
          <span className={s.softIcon}>
            <Icon name="domain" size={21} />
          </span>
          <div>
            <h3>{d.name}</h3>
            <p>
              {d.status === "Pending"
                ? "Waiting for a simulated verification"
                : "Simulated result only · DNS has not been checked"}
            </p>
          </div>
          <Badge status={d.status} />
          <div className={s.actions}>
            <Button
              onClick={() => {
                setState((st) => ({
                  ...st,
                  domains: st.domains.map((domain) =>
                    domain.id === d.id && domain.publicationId === publication.id
                      ? { ...domain, status: d.status === "Pending" ? "Demo verified" : "Pending" }
                      : domain,
                  ),
                }));
                notify(
                  d.status === "Pending"
                    ? "Demo verification complete. No DNS query or server change occurred."
                    : "Demo verification reset to pending.",
                );
              }}
            >
              {d.status === "Pending" ? "Simulate verification" : "Reset demo"}
            </Button>
            <Button variant="ghost" aria-label={"Remove " + d.name} onClick={() => setRemoving(d)}>
              <Icon name="trash" size={16} />
            </Button>
          </div>
        </Panel>
      ))}
      {!domains.length && (
        <Panel>
          <Empty
            title="Your own domain, your own home"
            description="Add a sample custom domain to explore the setup workflow."
          >
            <Button onClick={() => setAdding(true)}>Add demo domain</Button>
          </Empty>
        </Panel>
      )}
      <Panel className={s.domainGuide}>
        <h2>How a custom domain will connect</h2>
        <ol>
          <li>Add a domain you own to your publication.</li>
          <li>Use DNS records supplied by the future hosting provider.</li>
          <li>Verify ownership and wait for secure hosting to be provisioned.</li>
        </ol>
        <p className={s.info} style={{ marginTop: 15 }}>
          This demo does not provide production DNS records. Real domain ownership checks, SSL and
          sender-domain verification require backend and hosting integrations.
        </p>
      </Panel>
      <DemoNote>
        Custom website domains and verified email sender identities are separate settings.
      </DemoNote>
      {adding && (
        <Modal title="Add a demo domain" onClose={() => setAdding(false)}>
          <form onSubmit={add}>
            <Field
              label="Domain name"
              hint="Use the hostname only, without https:// or a page path."
            >
              <input name="domain" placeholder="journal.example.com" required maxLength={253} />
            </Field>
            {error && (
              <p className={s.error} role="alert">
                {error}
              </p>
            )}
            <p className={s.info}>
              Adding a domain creates a local sample record. It does not register, configure or
              connect a real domain.
            </p>
            <div className={s.formActions}>
              <Button onClick={() => setAdding(false)}>Cancel</Button>
              <Button type="submit" variant="primary">
                Add to demo
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {removing && (
        <Modal title="Remove demo domain?" onClose={() => setRemoving(null)}>
          <p className={s.muted}>{removing.name} will be removed from this dashboard session.</p>
          <div className={s.formActions}>
            <Button onClick={() => setRemoving(null)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                setState((st) => ({
                  ...st,
                  domains: st.domains.filter(
                    (d) => d.id !== removing.id || d.publicationId !== publication.id,
                  ),
                }));
                setRemoving(null);
                notify("Demo domain removed. No DNS configuration was changed.");
              }}
            >
              Remove domain
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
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

function CreatePublication({ onClose }: { onClose: () => void }) {
  const { setState, notify } = useDashboard();
  const { me } = useAccount();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const address = slugEdited ? slug : slugify(name);

  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const created = await api<ApiPublication>("/publications", {
        method: "POST",
        body: {
          name: name.trim(),
          slug: address,
          description: String(data.get("description")).trim() || null,
          category: String(data.get("category")) || null,
        },
      });
      // Created here with everything onboarding asks for, so it is finished straight away.
      const finished = await api<ApiPublication>("/publications/" + created.id, {
        method: "PATCH",
        body: { onboardingCompleted: true },
      });
      const publication = toPublication(finished, me);
      setState((st) => ({
        ...st,
        selectedId: publication.id,
        publications: [...st.publications, publication],
        members: [
          ...st.members,
          {
            id: makeId("member"),
            publicationId: publication.id,
            name: me.name ?? me.email,
            email: me.email,
            role: "Owner",
          },
        ],
        selectedWeb: { ...st.selectedWeb, [publication.id]: "cloudline" },
        selectedEmail: { ...st.selectedEmail, [publication.id]: DEFAULT_EMAIL_TEMPLATE_ID },
      }));
      notify(publication.name + " created and selected.");
      onClose();
    } catch (err) {
      setError(err as ApiError);
      setBusy(false);
    }
  }
  const slugError = error?.field("slug");
  const nameError = error?.field("name");
  return (
    <Modal title="Create a publication" onClose={onClose}>
      <form onSubmit={create}>
        <Field label="Publication name" error={nameError}>
          <input
            name="name"
            required
            maxLength={100}
            placeholder="Your Publication"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={!!nameError || undefined}
          />
        </Field>
        <Field
          label="Website address"
          error={slugError}
          hint={
            (address || "your-publication") + "." + SITE_DOMAIN + " · You can change this later."
          }
        >
          <input
            name="slug"
            required
            minLength={3}
            maxLength={40}
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            placeholder="your-publication"
            value={address}
            onChange={(e) => {
              setSlugEdited(true);
              setSlug(e.target.value.toLowerCase());
            }}
            aria-invalid={!!slugError || undefined}
          />
        </Field>
        <Field label="A few words about your publication">
          <textarea
            name="description"
            maxLength={500}
            placeholder="What will your readers discover here?"
          />
        </Field>
        <Field label="Category">
          <select name="category" defaultValue="">
            <option value="">Choose a category</option>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        {error && !slugError && !nameError && (
          <p className={s.error} role="alert">
            {error.message}
          </p>
        )}
        <div className={s.formActions}>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
            {busy ? "Creating…" : "Create publication"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
export function PublicationsScreen() {
  const { state, setState } = useDashboard();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const filtered = state.publications.filter((p) =>
    p.name.toLowerCase().includes(query.toLowerCase().trim()),
  );
  const count = state.publications.length;
  return (
    <>
      <PageIntro description="Your publications, each with its own stories, audience and identity.">
        <Button variant="primary" onClick={() => setCreating(true)}>
          <Icon name="plus" size={15} />
          New publication
        </Button>
      </PageIntro>
      <div className={s.toolbar}>
        <p className={s.muted}>
          {count} {count === 1 ? "publication" : "publications"} in your workspace
        </p>
        <Search value={query} onChange={setQuery} placeholder="Search your publications" />
      </div>
      <div className={s.publicationGrid}>
        {filtered.map((p) => (
          <Panel className={s.publicationCard} key={p.id}>
            <div className={s.publicationCardHeader}>
              <PublicationMark publication={p} />
              <div>
                <h3>{p.name}</h3>
                <small className={s.muted}>
                  {p.slug}.{SITE_DOMAIN} · {p.role ?? "Owner"}
                </small>
              </div>
              {state.selectedId === p.id && <Badge status="Active">Selected</Badge>}
            </div>
            {p.description ? (
              <p>{p.description}</p>
            ) : (
              <p className={s.muted}>No description yet.</p>
            )}
            <div className={s.publicationStats}>
              <div>
                <strong>
                  {state.subscribers
                    .filter((s) => s.publicationId === p.id)
                    .length.toLocaleString("en-US")}
                </strong>
                Subscribers
              </div>
              <a className={s.textLink} href={publicationPostsHref(p.id)}>View posts</a>
            </div>
            <div className={s.actions}>
              <Link
                href="/dashboard"
                className={s.button + " " + (state.selectedId === p.id ? s.secondary : s.primary)}
                onClick={() => setState((st) => ({ ...st, selectedId: p.id }))}
              >
                Open publication
                <Icon name="arrow" size={13} />
              </Link>
              {state.selectedId === p.id && (
                <Link href="/dashboard/settings" className={s.button + " " + s.ghost}>
                  Settings
                  <Icon name="settings" size={13} />
                </Link>
              )}
            </div>
          </Panel>
        ))}
      </div>
      {!filtered.length && (
        <Empty title="No matching publications" description="Try another name.">
          <Button onClick={() => setQuery("")}>Clear search</Button>
        </Empty>
      )}
      {creating && <CreatePublication onClose={() => setCreating(false)} />}
    </>
  );
}

/** The uploaded logo, or the publication's initials. */
function PublicationMark({ publication }: { publication: Publication }) {
  return (
    <span className={s.publicationAvatar} style={{ background: publication.color }}>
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

function GeneralSettings() {
  return (
    <>
      <PublicationDetailsSettings />
      <MailingAddressSettings />
    </>
  );
}

function PublicationDetailsSettings() {
  const { publication, setState, notify, record } = useDashboard();
  const apply = useApplyPublication();
  const editable = canEditPublication(publication);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const sender = String(data.get("sender")).trim();
    const replyTo = String(data.get("replyTo")).trim().toLowerCase();
    setBusy(true);
    setError(null);
    try {
      const updated = await api<ApiPublication>("/publications/" + publication.id, {
        method: "PATCH",
        body: {
          name: String(data.get("name")).trim(),
          slug: String(data.get("slug")).trim().toLowerCase(),
          description: String(data.get("description")).trim() || null,
          category: String(data.get("category")) || null,
        },
      });
      apply(updated);
      // Sender details are kept in the dashboard until email sending is connected.
      setState((st) => ({
        ...st,
        publications: st.publications.map((p) =>
          p.id === publication.id ? { ...p, sender: sender || p.sender, replyTo } : p,
        ),
      }));
      record("Updated the publication details.");
      notify("Publication details saved.");
    } catch (err) {
      setError(err as ApiError);
    } finally {
      setBusy(false);
    }
  }
  const slugError = error?.field("slug");
  const nameError = error?.field("name");
  return (
    <Panel className={s.settingsPanel}>
      <h2>Publication details</h2>
      <p>The essentials that help readers get to know you.</p>
      {!editable && <ReadOnlyNote publication={publication} />}
      <form onSubmit={save}>
        <fieldset className={s.plainFieldset} disabled={!editable || busy}>
          <Field label="Publication name" error={nameError}>
            <input
              name="name"
              defaultValue={publication.name}
              required
              maxLength={100}
              aria-invalid={!!nameError || undefined}
            />
          </Field>
          <Field label="Description">
            <textarea name="description" defaultValue={publication.description} maxLength={500} />
          </Field>
          <div className={s.fieldRow}>
            <Field
              label="Website address"
              error={slugError}
              hint={
                "Your site is at " +
                publication.slug +
                "." +
                SITE_DOMAIN +
                ". Changing this breaks links to the old address."
              }
            >
              <input
                name="slug"
                defaultValue={publication.slug}
                required
                minLength={3}
                maxLength={40}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                aria-invalid={!!slugError || undefined}
              />
            </Field>
            <Field label="Category">
              <select name="category" defaultValue={publication.category ?? ""}>
                <option value="">No category</option>
                {CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
          </div>
          <div className={s.fieldRow}>
            <Field label="Email sender name" hint="Used once email sending is connected.">
              <input name="sender" defaultValue={publication.sender} maxLength={100} />
            </Field>
            <Field label="Reply-to address" hint="Used once email sending is connected.">
              <input
                type="email"
                name="replyTo"
                defaultValue={publication.replyTo}
                maxLength={200}
              />
            </Field>
          </div>
          {error && !slugError && !nameError && (
            <p className={s.error} role="alert">
              {error.message}
            </p>
          )}
          {editable && (
            <div className={s.formActions}>
              <Button variant="primary" type="submit">
                {busy ? "Saving…" : "Save changes"}
              </Button>
            </div>
          )}
        </fieldset>
      </form>
    </Panel>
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
  const saved = publication.mailingAddressFields ?? blankAddress;
  const [address, setAddress] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const changed = addressFields.some(({ key }) => address[key] !== saved[key]);
  const hasAddress = addressFields.some(({ key }) => address[key].trim());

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
      <h2>Mailing address</h2>
      <p>This address appears in the footer of your publication’s emails.</p>
      {publication.mailingAddress && !publication.mailingAddressFields && (
        <p className={s.info}>The current mailing address is {publication.mailingAddress}</p>
      )}
      <form onSubmit={save}>
        <fieldset className={s.plainFieldset} disabled={!editable || busy}>
          {field(addressFields[0])}
          <div className={s.fieldRow}>{addressFields.slice(1, 3).map(field)}</div>
          <div className={s.fieldRow}>{addressFields.slice(3).map(field)}</div>
          {error && <p className={s.error} role="alert">{error.message}</p>}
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
    <Panel className={s.settingsPanel}>
      <h2>Branding</h2>
      <p>Your logo, used across your website and emails.</p>
      {!editable && <ReadOnlyNote publication={publication} />}
      <form onSubmit={save}>
        <fieldset className={s.plainFieldset} disabled={!editable || busy}>
          <div className={s.brandingPreview}>
            <PublicationMark publication={{ ...publication, logoUrl: shown }} />
            <div>
              <h3>{publication.name}</h3>
              <small className={s.muted}>
                {logo ? logo.name : shown ? "Current logo" : "No logo · showing your initials"}
              </small>
            </div>
          </div>
          {editable && (
            <div className={s.logoActions}>
              <Button onClick={() => input.current?.click()}>
                <Icon name="image" size={14} />
                {shown ? "Replace logo" : "Upload logo"}
              </Button>
              {shown && (
                <Button
                  variant="ghost"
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
          <p className={s.muted}>PNG, JPG, WebP or GIF, up to 5 MB. A square image works best.</p>
          {error && (
            <p className={s.error} role="alert">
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
function TeamSettings() {
  const { publication, members, setState, notify } = useDashboard();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<Member | null>(null);
  function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const name = String(data.get("name")).trim();
    const email = String(data.get("email")).trim().toLowerCase();
    if (!name) return setError("Enter the member’s name.");
    if (members.some((m) => m.email.toLowerCase() === email))
      return setError("This person is already on the demo team.");
    setState((st) => ({
      ...st,
      members: [
        ...st.members,
        {
          id: makeId("member"),
          publicationId: publication.id,
          name,
          email,
          role: data.get("role") as Member["role"],
        },
      ],
    }));
    notify("Sample team member added. No invitation email was sent.");
    setAdding(false);
  }
  return (
    <Panel className={s.settingsPanel}>
      <div className={s.sectionHeader}>
        <h2>Your team</h2>
        <Button
          onClick={() => {
            setError("");
            setAdding(true);
          }}
        >
          <Icon name="plus" size={14} />
          Add demo member
        </Button>
      </div>
      <p>Good publications are built together. Explore a sample team.</p>
      {members.map((member) => (
        <div className={s.teamRow} key={member.id}>
          <span className={s.avatar}>{initials(member.name)}</span>
          <div>
            <h3>{member.name}</h3>
            <p>{member.email}</p>
          </div>
          {member.role === "Owner" ? (
            <Badge status="Owned">Owner</Badge>
          ) : (
            <>
              <select
                className={s.select}
                aria-label={"Role for " + member.name}
                value={member.role}
                onChange={(e) => {
                  const role = e.target.value as Member["role"];
                  setState((st) => ({
                    ...st,
                    members: st.members.map((m) =>
                      m.id === member.id && m.publicationId === publication.id ? { ...m, role } : m,
                    ),
                  }));
                  notify("Demo role updated. No server permissions were changed.");
                }}
              >
                <option>Editor</option>
                <option>Writer</option>
              </select>
              <Button
                variant="ghost"
                aria-label={"Remove " + member.name}
                onClick={() => setRemoving(member)}
              >
                <Icon name="close" size={14} />
              </Button>
            </>
          )}
        </div>
      ))}
      <DemoNote>
        Roles here are illustrative. Authentication, real invitations and role enforcement require a
        backend.
      </DemoNote>
      {adding && (
        <Modal title="Add a demo team member" onClose={() => setAdding(false)}>
          <form onSubmit={add}>
            <Field label="Full name">
              <input name="name" required maxLength={80} />
            </Field>
            <Field label="Email address">
              <input name="email" type="email" required />
            </Field>
            <Field label="Publication role">
              <select name="role">
                <option>Editor</option>
                <option>Writer</option>
              </select>
            </Field>
            {error && (
              <p className={s.error} role="alert">
                {error}
              </p>
            )}
            <DemoNote>No invitation email is sent.</DemoNote>
            <div className={s.formActions}>
              <Button onClick={() => setAdding(false)}>Cancel</Button>
              <Button type="submit" variant="primary">
                Add sample member
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {removing && (
        <Modal title="Remove sample team member?" onClose={() => setRemoving(null)}>
          <p className={s.muted}>{removing.name} will leave this demo team.</p>
          <div className={s.formActions}>
            <Button onClick={() => setRemoving(null)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                setState((st) => ({
                  ...st,
                  members: st.members.filter(
                    (m) => m.id !== removing.id || m.publicationId !== publication.id,
                  ),
                }));
                setRemoving(null);
                notify("Member removed from the demo team.");
              }}
            >
              Remove member
            </Button>
          </div>
        </Modal>
      )}
    </Panel>
  );
}
function NotificationPreferences() {
  const { publication, setState, notify } = useDashboard();
  return (
    <Panel className={s.settingsPanel}>
      <h2>Notifications</h2>
      <p>Choose what you would like to hear about your publication.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          setState((st) => ({
            ...st,
            publications: st.publications.map((p) =>
              p.id === publication.id
                ? {
                    ...p,
                    notifications: data.has("notifications"),
                    weeklyReport: data.has("weeklyReport"),
                  }
                : p,
            ),
          }));
          notify("Notification preferences saved in this demo. No delivery service is connected.");
        }}
      >
        <label className={s.notificationRow}>
          <div>
            <h3>Publication activity</h3>
            <p>Updates when your team adds or changes a story.</p>
          </div>
          <input type="checkbox" name="notifications" defaultChecked={publication.notifications} />
        </label>
        <label className={s.notificationRow}>
          <div>
            <h3>Weekly performance report</h3>
            <p>A look at your audience and stories from the past week.</p>
          </div>
          <input type="checkbox" name="weeklyReport" defaultChecked={publication.weeklyReport} />
        </label>
        <div className={s.formActions}>
          <Button type="submit" variant="primary">
            Save preferences
          </Button>
        </div>
      </form>
    </Panel>
  );
}
export function SettingsScreen({ initialTab = "general" }: { initialTab?: string }) {
  const { publication } = useDashboard();
  const [tab, setTab] = useState(initialTab);
  return (
    <>
      <PageIntro description="Make this space your own. Manage your publication’s details and preferences." />
      <div className={s.settingsLayout}>
        <nav className={s.settingsNav} aria-label="Publication settings">
          {[
            { value: "general", label: "General", icon: "settings" },
            { value: "branding", label: "Branding", icon: "image" },
            { value: "team", label: "Team", icon: "users" },
            { value: "notifications", label: "Notifications", icon: "bell" },
            { value: "welcome-email", label: "Welcome email", icon: "mail" },
            { value: "subscriber-onboarding", label: "Subscriber onboarding", icon: "users" },
          ].map((item) => (
            <button
              key={item.value}
              type="button"
              aria-pressed={tab === item.value}
              onClick={() => setTab(item.value)}
            >
              <Icon name={item.icon} size={16} />
              {item.label}
            </button>
          ))}
        </nav>
        {tab === "general" ? (
          <GeneralSettings key={publication.id} />
        ) : tab === "branding" ? (
          <BrandingSettings key={publication.id} />
        ) : tab === "team" ? (
          <TeamSettings />
        ) : tab === "notifications" ? (
          <NotificationPreferences key={publication.id} />
        ) : tab === "subscriber-onboarding" ? (
          <SubscriberOnboardingPanel key={publication.id} publication={publication} />
        ) : (
          <WelcomeEmailSettings key={publication.id} publication={publication} />
        )}
      </div>
      <DemoNote>
        Team, publication activity, and weekly report preferences are sample settings.
      </DemoNote>
    </>
  );
}
