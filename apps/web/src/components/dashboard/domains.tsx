"use client";
import { useCallback, useEffect, useState } from "react";
import { useDashboard } from "@/dashboard/store";
import { ApiError } from "@/lib/api";
import {
  addDomain,
  checkDomain,
  checkForwarding,
  listDomains,
  removeDomain,
  type ApiDomain,
  type DomainList,
  type Forwarding,
} from "@/lib/domains";
import { siteUrl } from "@/lib/publication";
import { CopyValue, DnsTable } from "./dns-table";
import { SendingSection } from "./sending-domain";
import { Icon } from "./icon";
import { PlanLocked, usePublinnPlan } from "./publinn-plan";
import { Badge, Button, Field, Modal, Panel } from "./ui";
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
  const refused = usePublinnPlan().data?.refused.ownWebsiteDomain;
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
    <div className={s.domainStack}>
      <Panel className={s.domainPanel}>
        <div className={s.domainHeading}>
          <div>
            <h2>Website address</h2>
            <p>Where readers find your publication.</p>
          </div>
          {canManage && list?.available && !domain && !refused && (
            <Button variant="primary" onClick={() => setAdding(true)}>
              <Icon name="plus" size={15} /> Connect domain
            </Button>
          )}
        </div>
        <div className={s.domainAddress}>
          <div className={s.domainName}>
            <span className={s.sitePageIcon}>
              <Icon name="globe" size={18} />
            </span>
            <div>
              <a href={siteUrl(publication.slug)} target="_blank" rel="noopener noreferrer">
                {freeAddress}
              </a>
              <small>
                {verified
                  ? "Free address · Readers are sent on to " + domain.hostname
                  : "Free address · Always included"}
              </small>
            </div>
          </div>
          <Badge status="Active" />
        </div>
        {list && !list.available && (
          <p className={s.domainWarning}>Custom domains aren’t available on this server yet.</p>
        )}
      </Panel>

      {canManage && list?.available && !domain && <PlanLocked message={refused} />}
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
          key={domain.id}
          domain={domain}
          target={list.target}
          canManage={canManage}
          onChange={replace}
          onRemove={() => setRemoving(domain)}
        />
      )}

      {list?.available && !verified && !(refused && !domain) && (
        <Panel className={s.domainPanel}>
          <div className={s.domainHeading}>
            <h2>How connecting a domain works</h2>
          </div>
          <ol className={s.domainSteps}>
            <li>
              Enter a domain you own. With a main domain such as yourname.com, your site goes live
              at www.yourname.com. With a subdomain such as news.yourname.com, it goes live there.
            </li>
            <li>
              Where your domain is managed (GoDaddy, Namecheap, Cloudflare…), add a CNAME record
              pointing it to <strong>{list.target}</strong>.
            </li>
            <li>
              We check it automatically and set up HTTPS. This usually takes a few minutes, and up
              to 24 hours while DNS updates.
            </li>
            <li>
              For a main domain, also forward yourname.com to www.yourname.com at your provider, so
              both addresses reach your site.
            </li>
          </ol>
          {list.simulated && (
            <p className={s.domainWarning}>
              Development server: verification is simulated and succeeds on the first check. No DNS
              is checked.
            </p>
          )}
        </Panel>
      )}

      <SendingSection canManage={canManage} />

      {!canManage && (
        <p className={s.domainNote}>Only Admins and the Owner can add or remove domains.</p>
      )}

      {adding && (
        <AddDomain
          onClose={() => setAdding(false)}
          onAdded={(added) => {
            setList((l) => ({ ...l, domains: [...l.domains, added] }));
            record("Added the domain " + added.hostname + ".");
            notify(
              added.mainDomain
                ? "Your site will be at " + added.hostname + ". Now follow the steps below."
                : "Domain added. Now add the CNAME record shown below.",
            );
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
    </div>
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
  const { mainDomain } = domain;
  const forwarding = useForwarding(publication.id, domain);

  async function check() {
    setChecking(true);
    setError("");
    if (mainDomain) void forwarding.check();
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
    <Panel className={s.domainPanel}>
      <div className={s.domainHeading}>
        <div>
          <h2>
            {verified ? (
              <a href={domain.url} target="_blank" rel="noopener noreferrer">
                {domain.hostname}
              </a>
            ) : (
              domain.hostname
            )}
          </h2>
          <p>
            {verified
              ? "Your site is live here with HTTPS."
              : (domain.lastError ?? "Waiting for the CNAME record.")}
          </p>
        </div>
        <div className={s.domainActions}>
          <Badge status={STATUS_LABEL[domain.status]} />
          {canManage && !verified && (
            <Button onClick={() => void check()} disabled={checking}>
              {checking ? "Checking…" : "Check now"}
            </Button>
          )}
          {canManage && (
            <Button variant="ghost" aria-label={"Remove " + domain.hostname} onClick={onRemove}>
              <Icon name="trash" size={16} />
            </Button>
          )}
        </div>
      </div>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      {!verified && (
        <div className={s.domainBody}>
          {mainDomain && (
            <p className={s.domainNote}>
              Your site’s address will be <strong>{domain.hostname}</strong>. Most providers can’t
              connect <strong>{mainDomain}</strong> directly, so you forward it there in step 2.
            </p>
          )}
          <h3 className={s.dnsHeading}>
            {mainDomain && "Step 1: "}Add this record where your domain is managed
          </h3>
          <DnsTable
            records={
              routing.length ? routing : [{ type: "CNAME", name: domain.hostname, value: target }]
            }
          />
          {ownership.length > 0 && (
            <>
              <h3 className={s.dnsHeading}>Optional: speeds up verification</h3>
              <DnsTable records={ownership} />
            </>
          )}
          <p className={s.domainNote}>
            If your domain uses Cloudflare, set this record to <strong>DNS only</strong> (grey
            cloud). Some providers want only the first part of the name, e.g.{" "}
            <code>{domain.hostname.split(".")[0]}</code>. If a record with that name already exists
            (GoDaddy adds <code>www</code> by default), edit it instead of adding a new one: a name
            can have only one CNAME.
          </p>
        </div>
      )}
      {mainDomain && (
        <ForwardingStep
          mainDomain={mainDomain}
          domain={domain}
          forwarding={forwarding}
          step={verified ? null : 2}
        />
      )}
    </Panel>
  );
}

/** Looks up whether the main domain forwards to the site: when the card opens, and on request. */
function useForwarding(publicationId: string, { id, mainDomain }: ApiDomain) {
  const [result, setResult] = useState<Forwarding | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(mainDomain !== null);

  const run = useCallback(
    () =>
      checkForwarding(publicationId, id)
        .then((fresh) => {
          setResult(fresh);
          setError("");
        })
        .catch((err) => setError(err instanceof Error ? err.message : "Couldn’t check forwarding."))
        .finally(() => setChecking(false)),
    [publicationId, id],
  );
  useEffect(() => {
    if (mainDomain) void run();
  }, [mainDomain, run]);

  const check = () => {
    setChecking(true);
    return run();
  };
  return { result, error, checking, check };
}

/** Recommended, never required: the www. site goes live without it. */
function ForwardingStep({
  mainDomain,
  domain,
  forwarding: { result, error, checking, check },
  step,
}: {
  mainDomain: string;
  domain: ApiDomain;
  forwarding: ReturnType<typeof useForwarding>;
  step: number | null;
}) {
  const working =
    result !== null && [result.http, result.https].some((r) => r.status === "working");
  return (
    <div className={s.domainBody}>
      <div className={s.forwardHeading}>
        <h3 className={s.dnsHeading}>
          {step && "Step " + step + ": "}Forward {mainDomain} to your site (recommended)
        </h3>
        <Button onClick={() => void check()} disabled={checking}>
          {checking ? "Checking…" : "Check forwarding"}
        </Button>
      </div>
      {!working && (
        <>
          <p className={s.domainNote}>
            {domain.hostname} works without this. Until it’s set up, readers who type {mainDomain}{" "}
            may not reach your site. Look for “forwarding” or “redirect” where your domain is
            managed, and use these settings:
          </p>
          <dl className={s.forwardSettings}>
            <dt>Forward from</dt>
            <dd>
              <CopyValue text={mainDomain} />
            </dd>
            <dt>Forward to</dt>
            <dd>
              <CopyValue text={domain.url} />
            </dd>
            <dt>Type</dt>
            <dd>Permanent (301)</dd>
            <dt>Path</dt>
            <dd>Keep the page path, if your provider offers it</dd>
          </dl>
        </>
      )}
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      {result ? (
        <ul className={s.forwardResults} aria-label="Forwarding check" aria-live="polite">
          {(["http", "https"] as const).map((scheme) => (
            <li key={scheme}>
              <code>{scheme + "://" + mainDomain}</code>
              <Badge status={result[scheme].status === "working" ? "Active" : "Pending"}>
                {result[scheme].status === "working" ? "Working" : "Not working"}
              </Badge>
              {result[scheme].message !== "Working." && <p>{result[scheme].message}</p>}
            </li>
          ))}
        </ul>
      ) : (
        checking && <p className={s.domainNote}>Checking whether {mainDomain} forwards…</p>
      )}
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
          hint="For a main domain such as yourname.com, your site goes live at www.yourname.com. You can also use a subdomain such as news.yourname.com."
          error={fieldError}
        >
          <input
            name="hostname"
            placeholder="yourname.com"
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
  const refused = usePublinnPlan().data?.refused.ownWebsiteDomain;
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
        You can then delete the CNAME record
        {domain.mainDomain && " and the forwarding from " + domain.mainDomain} at your domain
        provider.
      </p>
      {refused && <p className={s.domainWarning}>You can’t add it again on this plan. {refused}</p>}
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
