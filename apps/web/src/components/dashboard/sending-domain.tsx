"use client";
import { useCallback, useEffect, useState } from "react";
import { useDashboard } from "@/dashboard/store";
import { ApiError } from "@/lib/api";
import {
  addSendingDomain,
  checkSendingDomain,
  listSendingDomains,
  removeSendingDomain,
  setSendingAddress,
  type SendingDomain,
  type SendingDomains,
} from "@/lib/email-sending";
import { DnsTable } from "./dns-table";
import { Icon } from "./icon";
import { PlanLocked, usePublinnPlan } from "./publinn-plan";
import { Badge, Button, Field, Modal, Panel } from "./ui";
import s from "./dashboard.module.css";

const STATUS_LABEL: Record<SendingDomain["status"], string> = {
  PENDING: "Pending",
  VERIFIED: "Active",
  FAILED: "Failed",
};
const POLL_MS = 20_000;

/**
 * The address newsletters come from: the free one on our domain, or the writer's own
 * once their domain's DKIM records are verified in SES.
 */
export function SendingSection({ canManage }: { canManage: boolean }) {
  const { publication, notify, record } = useDashboard();
  const refused = usePublinnPlan().data?.refused.ownSendingDomain;
  const [loaded, setLoaded] = useState<{ publicationId: string; data: SendingDomains } | null>(
    null,
  );
  const [loadError, setLoadError] = useState("");
  const data = loaded?.publicationId === publication.id ? loaded.data : null;
  const [editing, setEditing] = useState<"add" | "change" | null>(null);
  const [removing, setRemoving] = useState(false);

  const load = useCallback(async () => {
    try {
      setLoaded({ publicationId: publication.id, data: await listSendingDomains(publication.id) });
      setLoadError("");
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Couldn’t load your email settings.");
    }
  }, [publication.id]);

  useEffect(() => {
    let active = true;
    listSendingDomains(publication.id)
      .then((fresh) => active && setLoaded({ publicationId: publication.id, data: fresh }))
      .catch(
        (err) =>
          active &&
          setLoadError(err instanceof Error ? err.message : "Couldn’t load your email settings."),
      );
    return () => {
      active = false;
    };
  }, [publication.id]);

  const domain = data?.domain ?? null;
  const waiting = !!domain && domain.status !== "VERIFIED";
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, load]);

  return (
    <>
      {loadError && (
        <p className={s.error} role="alert">
          {loadError}{" "}
          <button type="button" className={s.linkButton} onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {!data && !loadError && <p className={s.muted}>Loading your email settings…</p>}

      {data && (
        <Panel className={s.domainPanel}>
          <div className={s.domainHeading}>
            <div>
              <h2>Email sending</h2>
              <p>The address your newsletters come from.</p>
            </div>
            {canManage && data.available && !domain && !refused && (
              <Button variant="primary" onClick={() => setEditing("add")}>
                <Icon name="plus" size={15} /> Add sending address
              </Button>
            )}
          </div>
          <div className={s.domainAddress}>
            <div className={s.domainName}>
              <span className={s.sitePageIcon}>
                <Icon name="mail" size={18} />
              </span>
              <div>
                {data.sender.name} &lt;{data.sender.address}&gt;
                <small>
                  {data.sender.own
                    ? "Newsletters are sent from your own domain."
                    : "Free address · Newsletters are sent from here until your own address is verified."}
                </small>
              </div>
            </div>
            <Badge status="Active" />
          </div>
          {!data.available && (
            <p className={s.domainWarning}>Email sending isn’t configured on this server yet.</p>
          )}
        </Panel>
      )}

      {data && domain && (
        <SendingDomainCard
          domain={domain}
          canManage={canManage}
          onChange={(updated) =>
            setLoaded((cur) => cur && { ...cur, data: { ...cur.data, domain: updated } })
          }
          onVerified={() => void load()}
          onChangeAddress={() => setEditing("change")}
          onRemove={() => setRemoving(true)}
        />
      )}

      {canManage && data?.available && !domain && <PlanLocked message={refused} />}
      {data?.available && !domain && !refused && (
        <Panel className={s.domainPanel}>
          <div className={s.domainHeading}>
            <h2>Send from your own address</h2>
          </div>
          <ol className={s.domainSteps}>
            <li>Enter the address you want to send from, such as hello@yourname.com.</li>
            <li>
              Add the DNS records we show you where your domain is managed. They prove the domain is
              yours and sign every email, so it lands in the inbox instead of spam.
            </li>
            <li>
              Once they’re verified, usually within an hour, your newsletters come from your
              address.
            </li>
          </ol>
          {data.simulated && (
            <p className={s.domainWarning}>
              Development server: verification is simulated and succeeds on the first check. No DNS
              is checked and no email leaves this computer.
            </p>
          )}
        </Panel>
      )}

      {editing && (
        <AddressModal
          domain={editing === "change" ? domain : null}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setLoaded((cur) => cur && { ...cur, data: { ...cur.data, domain: saved } });
            if (editing === "add") {
              record("Added the sending address " + saved.address + ".");
              notify("Address added. Now add the DNS records shown below.");
            } else notify("Sending address changed.");
            setEditing(null);
            void load();
          }}
        />
      )}
      {removing && domain && (
        <RemoveSending
          domain={domain}
          platformAddress={data!.platformAddress}
          onClose={() => setRemoving(false)}
          onRemoved={() => {
            record("Removed the sending domain " + domain.hostname + ".");
            notify("Newsletters are sent from " + data!.platformAddress + " again.");
            setRemoving(false);
            void load();
          }}
        />
      )}
    </>
  );
}

function SendingDomainCard({
  domain,
  canManage,
  onChange,
  onVerified,
  onChangeAddress,
  onRemove,
}: {
  domain: SendingDomain;
  canManage: boolean;
  onChange: (d: SendingDomain) => void;
  onVerified: () => void;
  onChangeAddress: () => void;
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
      const updated = await checkSendingDomain(publication.id, domain.id);
      onChange(updated);
      if (updated.status === "VERIFIED" && !verified) {
        notify("Verified. Newsletters now come from " + (updated.address ?? domain.hostname) + ".");
        onVerified();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t check the domain.");
    } finally {
      setChecking(false);
    }
  }

  const dkim = domain.dnsRecords.filter((r) => r.purpose === "dkim");
  const bounce = domain.dnsRecords.filter((r) => r.purpose === "bounce");
  const dmarc = domain.dnsRecords.filter((r) => r.purpose === "dmarc");
  const bounceDone = bounce.every((r) => r.status === "verified");

  return (
    <Panel className={s.domainPanel}>
      <div className={s.domainHeading}>
        <div>
          <h2>{domain.address ?? domain.hostname}</h2>
          <p>
            {verified
              ? "Verified. Every newsletter is signed by " + domain.hostname + "."
              : (domain.lastError ?? "Waiting for the DKIM records.")}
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
            <>
              <Button variant="ghost" onClick={onChangeAddress}>
                Change address
              </Button>
              <Button variant="ghost" aria-label={"Remove " + domain.hostname} onClick={onRemove}>
                <Icon name="trash" size={16} />
              </Button>
            </>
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
          <h3 className={s.dnsHeading}>Required: add these 3 records to verify your domain</h3>
          <DnsTable records={dkim} />
        </div>
      )}
      {(!verified || !bounceDone) && (
        <div className={s.domainBody}>
          <h3 className={s.dnsHeading}>Recommended: bounce handling, so mail passes SPF</h3>
          <DnsTable records={bounce} />
        </div>
      )}
      {!verified && (
        <div className={s.domainBody}>
          <h3 className={s.dnsHeading}>
            Recommended: a DMARC policy, if your domain doesn’t have one
          </h3>
          <DnsTable records={dmarc} />
          <p className={s.domainNote}>
            If your domain uses Cloudflare, set the CNAME records to <strong>DNS only</strong> (grey
            cloud). Some providers add your domain to the name themselves: then enter only the part
            before <code>.{domain.hostname}</code>. If you already send email from this domain with
            another service, keep its SPF and DMARC records as they are; these records sit on{" "}
            <code>mail.{domain.hostname}</code> and don’t change them.
          </p>
        </div>
      )}
    </Panel>
  );
}

function AddressModal({
  domain,
  onClose,
  onSaved,
}: {
  /** Null to add an address on a new domain; else change the address on this one. */
  domain: SendingDomain | null;
  onClose: () => void;
  onSaved: (d: SendingDomain) => void;
}) {
  const { publication } = useDashboard();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const address = String(new FormData(e.currentTarget).get("address") ?? "").trim();
    setBusy(true);
    setError(null);
    try {
      onSaved(
        domain
          ? await setSendingAddress(publication.id, domain.id, address)
          : await addSendingDomain(publication.id, address),
      );
    } catch (err) {
      setError(
        err instanceof ApiError ? err : new ApiError(0, "error", "Couldn’t save the address."),
      );
      setBusy(false);
    }
  }

  const fieldError = error?.field("address");
  return (
    <Modal title={domain ? "Change sending address" : "Add a sending address"} onClose={onClose}>
      <form onSubmit={submit}>
        <Field
          label="Send newsletters from"
          hint={
            domain
              ? "Any address at " + domain.hostname + ". It doesn’t need its own mailbox."
              : "An address at a domain you own. It doesn’t need its own mailbox; set a reply-to address in Email settings for replies."
          }
          error={fieldError}
        >
          <input
            name="address"
            type="email"
            placeholder={domain ? "news@" + domain.hostname : "hello@yourname.com"}
            defaultValue={domain?.address ?? ""}
            required
            maxLength={254}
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
            {busy ? "Saving…" : domain ? "Save" : "Add address"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function RemoveSending({
  domain,
  platformAddress,
  onClose,
  onRemoved,
}: {
  domain: SendingDomain;
  platformAddress: string;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const { publication } = useDashboard();
  const refused = usePublinnPlan().data?.refused.ownSendingDomain;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function remove() {
    setBusy(true);
    setError("");
    try {
      await removeSendingDomain(publication.id, domain.id);
      onRemoved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t remove the domain.");
      setBusy(false);
    }
  }
  return (
    <Modal title="Stop sending from this domain?" onClose={onClose}>
      <p className={s.muted}>
        Newsletters will come from {platformAddress} again. You can then delete the DNS records for{" "}
        {domain.hostname}.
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
          {busy ? "Removing…" : "Remove"}
        </Button>
      </div>
    </Modal>
  );
}
