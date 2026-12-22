"use client";
import { useCallback, useEffect, useState } from "react";
import { useDashboard } from "@/dashboard/store";
import { ApiError } from "@/lib/api";
import {
  addDomain,
  checkDomain,
  listDomains,
  removeDomain,
  type ApiDomain,
  type DnsRecord,
  type DomainList,
} from "@/lib/domains";
import { siteUrl } from "@/lib/publication";
import { Icon } from "./icon";
import { Badge, Button, Empty, Field, Modal, PageIntro, Panel } from "./ui";
import s from "./dashboard.module.css";

const STATUS_LABEL: Record<ApiDomain["status"], string> = {
  PENDING: "Pending",
  VERIFIED: "Active",
  FAILED: "Failed",
};
// While a domain waits for DNS, the page re-reads it this often (the API checks every minute).
const POLL_MS = 20_000;

/** A writer's own website domain, connected through one CNAME record. */
export function DomainsScreen() {
  const { publication, notify, record } = useDashboard();
  const canManage = publication.permissions
    ? publication.permissions.includes("domains.manage")
    : true;
  // Kept with the publication it belongs to, so switching publications shows "Loading…".
  const [loaded, setLoaded] = useState<{ publicationId: string; list: DomainList } | null>(null);
  const [loadError, setLoadError] = useState("");
  const list = loaded?.publicationId === publication.id ? loaded.list : null;
  const setList = (update: (l: DomainList) => DomainList) =>
    setLoaded((cur) => cur && { ...cur, list: update(cur.list) });
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ApiDomain | null>(null);
  const freeAddress = new URL(siteUrl(publication.slug)).host;

  const load = useCallback(async () => {
    try {
      const fresh = await listDomains(publication.id);
      setLoaded({ publicationId: publication.id, list: fresh });
      setLoadError("");
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Couldn’t load your domains.");
    }
  }, [publication.id]);

  useEffect(() => {
    let active = true;
    listDomains(publication.id)
      .then((fresh) => active && setLoaded({ publicationId: publication.id, list: fresh }))
      .catch(
        (err) =>
          active &&
          setLoadError(err instanceof Error ? err.message : "Couldn’t load your domains."),
      );
    return () => {
      active = false;
    };
  }, [publication.id]);

  const waiting = list?.domains.some((d) => d.status !== "VERIFIED") ?? false;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, load]);

  const replace = (domain: ApiDomain) =>
    setList((l) => ({ ...l, domains: l.domains.map((d) => (d.id === domain.id ? domain : d)) }));

  const domain = list?.domains[0] ?? null;
  const verified = domain?.status === "VERIFIED";

  return (
    <>
      <PageIntro description="Give your publication an address that feels like home.">
        {canManage && list?.available && !domain && (
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Icon name="plus" size={15} />
            Add domain
          </Button>
        )}
      </PageIntro>

      <Panel className={s.domainCard}>
        <span className={s.softIcon}>
          <Icon name="globe" size={21} />
        </span>
        <div>
          <h3>{freeAddress}</h3>
          <p>
            {verified
              ? "Free address · Readers are sent on to " + domain.hostname
              : "Free address · Always included"}
          </p>
        </div>
        <Badge status="Active" />
      </Panel>

      {loadError && (
        <p className={s.error} role="alert">
          {loadError}{" "}
          <button type="button" className={s.linkButton} onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {!list && !loadError && <p className={s.muted}>Loading your domains…</p>}

      {list && domain && (
        <DomainCard
          domain={domain}
          target={list.target}
          canManage={canManage}
          onChange={replace}
          onRemove={() => setRemoving(domain)}
        />
      )}

      {list && !domain && (
        <Panel>
          <Empty
            title="Your own domain, your own home"
            description={
              list.available
                ? "Connect a domain you own, such as news.yourname.com. Your site moves there and the free address forwards readers."
                : "Custom domains aren’t available on this server yet."
            }
          >
            {canManage && list.available && (
              <Button onClick={() => setAdding(true)}>Add domain</Button>
            )}
          </Empty>
        </Panel>
      )}

      {list && (
        <Panel className={s.domainGuide}>
          <h2>How connecting a domain works</h2>
          <ol>
            <li>Add a subdomain you own, such as news.yourname.com or www.yourname.com.</li>
            <li>
              Where your domain is managed (GoDaddy, Namecheap, Cloudflare…), add a CNAME record
              pointing it to <strong>{list.target}</strong>.
            </li>
            <li>
              We check it automatically and set up HTTPS. This usually takes a few minutes, and up
              to 24 hours while DNS updates.
            </li>
          </ol>
          {list.simulated && (
            <p className={s.info} style={{ marginTop: 15 }}>
              Development server: verification is simulated and succeeds on the first check. No DNS
              is checked.
            </p>
          )}
        </Panel>
      )}

      {!canManage && <p className={s.info}>Only owners and admins can add or remove domains.</p>}

      {adding && (
        <AddDomain
          onClose={() => setAdding(false)}
          onAdded={(added) => {
            setList((l) => ({ ...l, domains: [...l.domains, added] }));
            record("Added the domain " + added.hostname + ".");
            notify("Domain added. Now add the CNAME record shown below.");
            setAdding(false);
          }}
        />
      )}
      {removing && (
        <RemoveDomain
          domain={removing}
          freeAddress={freeAddress}
          onClose={() => setRemoving(null)}
          onRemoved={() => {
            setList((l) => ({ ...l, domains: l.domains.filter((d) => d.id !== removing.id) }));
            record("Removed the domain " + removing.hostname + ".");
            notify(removing.hostname + " was removed.");
            setRemoving(null);
          }}
        />
      )}
    </>
  );
}

function DomainCard({
  domain,
  target,
  canManage,
  onChange,
  onRemove,
}: {
  domain: ApiDomain;
  target: string;
  canManage: boolean;
  onChange: (d: ApiDomain) => void;
  onRemove: () => void;
}) {
  const { publication, notify } = useDashboard();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const verified = domain.status === "VERIFIED";

  async function check() {
    setChecking(true);
    setError("");
    try {
      const updated = await checkDomain(publication.id, domain.id);
      onChange(updated);
      if (updated.status === "VERIFIED" && !verified) notify(domain.hostname + " is live.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t check the domain.");
    } finally {
      setChecking(false);
    }
  }

  const routing = domain.dnsRecords.filter((r) => r.purpose === "routing");
  const ownership = domain.dnsRecords.filter((r) => r.purpose === "ownership");

  return (
    <Panel className={s.domainSetup}>
      <div className={s.domainCard} style={{ marginBottom: 0, padding: 0 }}>
        <span className={s.softIcon}>
          <Icon name="domain" size={21} />
        </span>
        <div>
          <h3>
            {verified ? (
              <a href={domain.url} target="_blank" rel="noopener noreferrer">
                {domain.hostname}
              </a>
            ) : (
              domain.hostname
            )}
          </h3>
          <p>
            {verified
              ? "Your site is live here with HTTPS."
              : (domain.lastError ?? "Waiting for the CNAME record.")}
          </p>
        </div>
        <Badge status={STATUS_LABEL[domain.status]} />
        {canManage && (
          <div className={s.actions}>
            {!verified && (
              <Button onClick={() => void check()} disabled={checking}>
                {checking ? "Checking…" : "Check now"}
              </Button>
            )}
            <Button variant="ghost" aria-label={"Remove " + domain.hostname} onClick={onRemove}>
              <Icon name="trash" size={16} />
            </Button>
          </div>
        )}
      </div>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      {!verified && (
        <>
          <h4 className={s.dnsHeading}>Add this record where your domain is managed</h4>
          <DnsTable
            records={
              routing.length
                ? routing
                : [{ type: "CNAME", name: domain.hostname, value: target, purpose: "routing" }]
            }
          />
          {ownership.length > 0 && (
            <>
              <h4 className={s.dnsHeading}>Optional: speeds up verification</h4>
              <DnsTable records={ownership} />
            </>
          )}
          <p className={s.info}>
            If your domain uses Cloudflare, set this record to <strong>DNS only</strong> (grey
            cloud). Some providers want only the first part of the name, e.g.{" "}
            <code>{domain.hostname.split(".")[0]}</code>. If a record with that name already exists
            (GoDaddy adds <code>www</code> by default), edit it instead of adding a new one: a name
            can have only one CNAME.
          </p>
        </>
      )}
    </Panel>
  );
}

function DnsTable({ records }: { records: DnsRecord[] }) {
  const { notify } = useDashboard();
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      notify("Copied.");
    } catch {
      notify("Couldn’t copy. Select the text and copy it instead.");
    }
  }
  return (
    <div className={s.dnsTable} role="table" aria-label="DNS records">
      <div role="row" className={s.dnsRow + " " + s.dnsHead}>
        <span role="columnheader">Type</span>
        <span role="columnheader">Name</span>
        <span role="columnheader">Value</span>
      </div>
      {records.map((r) => (
        <div role="row" className={s.dnsRow} key={r.type + r.name}>
          <span role="cell">{r.type}</span>
          {[r.name, r.value].map((text) => (
            <span role="cell" key={text} className={s.dnsValue}>
              <code>{text}</code>
              <button type="button" aria-label={"Copy " + text} onClick={() => void copy(text)}>
                <Icon name="copy" size={14} />
              </button>
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

function AddDomain({ onClose, onAdded }: { onClose: () => void; onAdded: (d: ApiDomain) => void }) {
  const { publication } = useDashboard();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const hostname = String(new FormData(e.currentTarget).get("hostname") ?? "").trim();
    setBusy(true);
    setError(null);
    try {
      onAdded(await addDomain(publication.id, hostname));
    } catch (err) {
      setError(
        err instanceof ApiError ? err : new ApiError(0, "error", "Couldn’t add the domain."),
      );
    } finally {
      setBusy(false);
    }
  }

  const fieldError = error?.field("hostname");
  return (
    <Modal title="Add your domain" onClose={onClose}>
      <form onSubmit={submit}>
        <Field
          label="Domain"
          hint="A subdomain you own, such as news.yourname.com. No https:// or page path."
          error={fieldError}
        >
          <input
            name="hostname"
            placeholder="news.yourname.com"
            required
            maxLength={253}
            autoComplete="off"
            spellCheck={false}
            autoFocus
          />
        </Field>
        {error && !fieldError && (
          <p className={s.error} role="alert">
            {error.message}
          </p>
        )}
        <div className={s.formActions}>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? "Adding…" : "Add domain"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function RemoveDomain({
  domain,
  freeAddress,
  onClose,
  onRemoved,
}: {
  domain: ApiDomain;
  freeAddress: string;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const { publication } = useDashboard();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function remove() {
    setBusy(true);
    setError("");
    try {
      await removeDomain(publication.id, domain.id);
      onRemoved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t remove the domain.");
      setBusy(false);
    }
  }
  return (
    <Modal title="Remove this domain?" onClose={onClose}>
      <p className={s.muted}>
        Your site stops being served at {domain.hostname} and is available again at {freeAddress}.
        You can then delete the CNAME record at your domain provider.
      </p>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      <div className={s.formActions}>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="danger" onClick={() => void remove()} disabled={busy}>
          {busy ? "Removing…" : "Remove domain"}
        </Button>
      </div>
    </Modal>
  );
}
