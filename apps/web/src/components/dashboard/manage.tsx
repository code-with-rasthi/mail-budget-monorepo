"use client";
import Link from "next/link";
import { useState } from "react";
import { useDashboard } from "@/dashboard/store";
import { initials, makeId, type Domain, type Member, type Publication } from "@/dashboard/model";
import { defaultPublication } from "@/dashboard/data";
import { Icon } from "./icon";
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
function CreatePublication({ onClose }: { onClose: () => void }) {
  const { state, setState, notify } = useDashboard();
  const [error, setError] = useState("");
  function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const name = String(data.get("name")).trim();
    const slug = String(data.get("slug")).trim().toLowerCase();
    if (!name) return setError("A publication name is required.");
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))
      return setError("Use lowercase letters, numbers and single hyphens for the sample address.");
    if (state.publications.some((p) => p.slug === slug))
      return setError("This sample address is already in use in your workspace.");
    const id = makeId("publication");
    const publication: Publication = {
      ...defaultPublication,
      id,
      name,
      slug,
      description: String(data.get("description")).trim(),
      logo: initials(name),
      color: "#8793b0",
    };
    setState((st) => ({
      ...st,
      selectedId: id,
      publications: [...st.publications, publication],
      members: [
        ...st.members,
        {
          id: makeId("member"),
          publicationId: id,
          name: "Alex Morgan",
          email: "alex@example.com",
          role: "Owner",
        },
      ],
      selectedWeb: { ...st.selectedWeb, [id]: "cloudline" },
      selectedEmail: { ...st.selectedEmail, [id]: "weekly-letter" },
    }));
    notify(name + " created and selected in this demo. No server workspace was created.");
    onClose();
  }
  return (
    <Modal title="Create a publication" onClose={onClose}>
      <form onSubmit={create}>
        <Field label="Publication name">
          <input name="name" required maxLength={80} placeholder="Your Publication" />
        </Field>
        <Field label="Sample address" hint="A placeholder address ending in .budgetly.example">
          <input name="slug" required maxLength={60} placeholder="your-publication" />
        </Field>
        <Field label="A few words about your publication">
          <textarea
            name="description"
            maxLength={400}
            placeholder="What will your readers discover here?"
          />
        </Field>
        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
        <DemoNote>
          A new publication starts with an empty demo audience and content library.
        </DemoNote>
        <div className={s.formActions}>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">
            Create demo publication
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
  return (
    <>
      <PageIntro description="Your publications, each with its own stories, audience and identity.">
        <Button variant="primary" onClick={() => setCreating(true)}>
          <Icon name="plus" size={15} />
          New publication
        </Button>
      </PageIntro>
      <div className={s.toolbar}>
        <p className={s.muted}>{state.publications.length} publications in your workspace</p>
        <Search value={query} onChange={setQuery} placeholder="Search your publications" />
      </div>
      <div className={s.publicationGrid}>
        {filtered.map((p) => (
          <Panel className={s.publicationCard} key={p.id}>
            <div className={s.publicationCardHeader}>
              <span className={s.publicationAvatar} style={{ background: p.color }}>
                {p.logo}
              </span>
              <div>
                <h3>{p.name}</h3>
                <small className={s.muted}>Owner workspace</small>
              </div>
              {state.selectedId === p.id && <Badge status="Active">Selected</Badge>}
            </div>
            <p>{p.description}</p>
            <div className={s.publicationStats}>
              <div>
                <strong>
                  {state.subscribers
                    .filter((s) => s.publicationId === p.id)
                    .length.toLocaleString("en-US")}
                </strong>
                Subscribers
              </div>
              <div>
                <strong>{state.posts.filter((post) => post.publicationId === p.id).length}</strong>
                Posts
              </div>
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
        <Empty
          title="No matching publications"
          description="Try another name, or start a new demo publication."
        >
          <Button onClick={() => setQuery("")}>Clear search</Button>
        </Empty>
      )}
      <DemoNote>
        This is your publication switcher. It shows only the sample workspaces belonging to this
        demo account.
      </DemoNote>
      {creating && <CreatePublication onClose={() => setCreating(false)} />}
    </>
  );
}
function GeneralSettings() {
  const { publication, setState, notify, record } = useDashboard();
  const [error, setError] = useState("");
  function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const name = String(data.get("name")).trim();
    const sender = String(data.get("sender")).trim();
    if (!name || !sender) return setError("Publication and sender names cannot be blank.");
    setState((st) => ({
      ...st,
      publications: st.publications.map((p) =>
        p.id === publication.id
          ? {
              ...p,
              name,
              description: String(data.get("description")).trim(),
              sender,
              replyTo: String(data.get("replyTo")).trim().toLowerCase(),
            }
          : p,
      ),
    }));
    record("Updated the demo publication details.");
    setError("");
    notify("Publication details saved in this demo.");
  }
  return (
    <Panel className={s.settingsPanel}>
      <h2>Publication details</h2>
      <p>The essentials that help readers get to know you.</p>
      <form onSubmit={save}>
        <Field label="Publication name">
          <input name="name" defaultValue={publication.name} required maxLength={80} />
        </Field>
        <Field label="Description">
          <textarea name="description" defaultValue={publication.description} maxLength={400} />
        </Field>
        <Field
          label="Sample publication address"
          hint="Address changes will require backend validation and domain routing."
        >
          <input readOnly value={publication.slug + ".budgetly.example"} />
        </Field>
        <div className={s.fieldRow}>
          <Field label="Email sender name">
            <input name="sender" defaultValue={publication.sender} required maxLength={100} />
          </Field>
          <Field label="Reply-to address">
            <input
              type="email"
              name="replyTo"
              defaultValue={publication.replyTo}
              required
              maxLength={200}
            />
          </Field>
        </div>
        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
        <div className={s.formActions}>
          <Button variant="primary" type="submit">
            Save demo settings
          </Button>
        </div>
      </form>
    </Panel>
  );
}
function BrandingSettings() {
  const { publication, setState, notify } = useDashboard();
  const [color, setColor] = useState(publication.color);
  const [mark, setMark] = useState(publication.logo);
  return (
    <Panel className={s.settingsPanel}>
      <h2>Branding</h2>
      <p>A small signature that makes your publication feel like you.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!mark.trim()) return;
          setState((st) => ({
            ...st,
            publications: st.publications.map((p) =>
              p.id === publication.id ? { ...p, color, logo: mark.trim().toUpperCase() } : p,
            ),
          }));
          notify("Demo branding saved. The editor’s branding is managed separately.");
        }}
      >
        <div className={s.brandingPreview}>
          <span className={s.publicationAvatar} style={{ background: color }}>
            {mark}
          </span>
          <div>
            <h3>{publication.name}</h3>
            <small className={s.muted}>Publication identity preview</small>
          </div>
        </div>
        <Field
          label="Publication monogram"
          hint="Up to two characters for your dashboard workspace icon."
        >
          <input
            value={mark}
            onChange={(e) => setMark(e.target.value.toUpperCase())}
            maxLength={2}
            required
            pattern=".*\S.*"
          />
        </Field>
        <Field label="Brand color">
          <span className={s.colorInput}>
            <input
              aria-label="Brand color"
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
            />
            <span>{color.toUpperCase()}</span>
          </span>
        </Field>
        <p className={s.info}>
          This preview updates the dashboard’s publication icon. Website and newsletter branding
          remain in their existing independent editors.
        </p>
        <div className={s.formActions}>
          <Button type="submit" variant="primary">
            Save demo branding
          </Button>
        </div>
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
function NotificationSettings() {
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
export function SettingsScreen() {
  const [tab, setTab] = useState("general");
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
          <GeneralSettings />
        ) : tab === "branding" ? (
          <BrandingSettings />
        ) : tab === "team" ? (
          <TeamSettings />
        ) : (
          <NotificationSettings />
        )}
      </div>
      <DemoNote>
        Settings apply to the selected publication’s in-memory dashboard records only.
      </DemoNote>
    </>
  );
}
