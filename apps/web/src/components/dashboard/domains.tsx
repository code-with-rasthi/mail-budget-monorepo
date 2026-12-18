"use client";

import { useState, type FormEvent } from "react";
import { makeId, type Domain } from "@/dashboard/model";
import { useDashboard } from "@/dashboard/store";
import { siteUrl } from "@/lib/publication";
import { Icon } from "./icon";
import { Badge, Button, Field, Modal, Panel } from "./ui";
import s from "./dashboard.module.css";

const purposes = {
  website: {
    title: "Website",
    description: "Give your publication’s website a custom address.",
    records: [
      { type: "CNAME", host: "www", value: "sites.mailbudget.example" },
      { type: "TXT", host: "_site-verification", value: "sample-site-verification" },
    ],
  },
  email: {
    title: "Email sending",
    description: "Send newsletters from an address on your own domain.",
    records: [
      { type: "CNAME", host: "mail-preview", value: "send.mailbudget.example" },
      { type: "TXT", host: "_sender-verification", value: "sample-sender-verification" },
    ],
  },
};

const addedDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

export function DomainsScreen() {
  const { publication } = useDashboard();
  return <PublicationDomains key={publication.id} />;
}

function PublicationDomains() {
  const { publication, domains, setState, notify, record } = useDashboard();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Domain | null>(null);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<string>();
  const [failedChecks, setFailedChecks] = useState<Set<string>>(() => new Set());
  const site = new URL(siteUrl(publication.slug));
  const canManage = publication.permissions?.includes("domains.manage") ?? true;
  const selected = domains.find((domain) => domain.id === selectedId)
    ?? domains.find((domain) => domain.status === "Pending");
  const failed = selected?.status === "Pending" && failedChecks.has(selected.id);

  function openConnect() {
    setError("");
    setAdding(true);
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("domain")).trim().toLowerCase();
    if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(name)) {
      setError("Enter a domain such as journal.example.com, without a protocol, port or path.");
      return;
    }
    if (name === site.hostname || domains.some((domain) => domain.name === name)) {
      setError("This domain is already listed for your publication.");
      return;
    }
    const domain: Domain = {
      id: makeId("domain"),
      publicationId: publication.id,
      name,
      purpose: form.get("purpose") === "email" ? "email" : "website",
      status: "Pending",
      addedAt: new Date().toISOString(),
    };
    setState((state) => ({ ...state, domains: [...state.domains, domain] }));
    setSelectedId(domain.id);
    setAdding(false);
    record("Added " + name + " as a demo domain.");
    notify("Demo domain added for this dashboard session.");
  }

  function setStatus(domain: Domain, status: Domain["status"]) {
    setState((state) => ({
      ...state,
      domains: state.domains.map((entry) =>
        entry.id === domain.id && entry.publicationId === publication.id
          ? { ...entry, status }
          : entry,
      ),
    }));
    setFailedChecks((previous) => {
      const next = new Set(previous);
      next.delete(domain.id);
      return next;
    });
  }

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(site.href);
      notify("Publication address copied.");
    } catch {
      notify("Couldn’t copy the address. You can copy it from the link.");
    }
  }

  const connectButton = canManage && (
    <Button variant="primary" onClick={openConnect}>
      <Icon name="plus" size={15} /> Connect domain
    </Button>
  );
  const builtInAddress = (
    <div className={s.domainName}>
      <span className={s.sitePageIcon}><Icon name="globe" size={18} /></span>
      <div>
        <a href={site.href} target="_blank" rel="noreferrer">{site.host}</a>
        <small>Built-in publication address</small>
      </div>
    </div>
  );
  const copyButton = (
    <Button variant="ghost" onClick={copyAddress} aria-label="Copy publication address">
      <Icon name="copy" size={16} />
    </Button>
  );
  const setup = selected && (
    <DomainSetup
      domain={selected}
      failed={failed}
      canManage={canManage}
      onCheck={() => setFailedChecks((previous) => new Set(previous).add(selected.id))}
      onVerify={() => {
        setStatus(selected, "Demo verified");
        setSelectedId(selected.id);
        notify("Demo verification complete.");
      }}
      onReset={() => setStatus(selected, "Pending")}
    />
  );

  return (
    <div className={s.domainStack}>
      {failed && setup}
      {domains.length ? (
        <Panel className={s.domainPanel}>
          <div className={s.domainHeading}>
            <div>
              <h2>Your domains</h2>
              <p>Manage addresses for your website and newsletter.</p>
            </div>
            {connectButton}
          </div>
          <div className={s.tableScroll}>
            <table className={s.table + " " + s.domainTable} role="table" aria-label="Your domains">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">Domain</th>
                  <th role="columnheader" scope="col">Used for</th>
                  <th role="columnheader" scope="col">Status</th>
                  <th role="columnheader" scope="col">SSL</th>
                  <th role="columnheader" scope="col">Added</th>
                  <th role="columnheader" scope="col">Actions</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {domains.map((domain) => (
                  <tr key={domain.id} role="row">
                    <th role="rowheader" scope="row">
                      <div className={s.domainName}>
                        <span className={s.sitePageIcon}>
                          <Icon name={domain.purpose === "email" ? "mail" : "globe"} size={18} />
                        </span>
                        <div>{domain.name}<small>Custom domain demo</small></div>
                      </div>
                    </th>
                    <td role="cell" data-label="Used for">{purposes[domain.purpose ?? "website"].title}</td>
                    <td role="cell" data-label="Status"><Badge status={domain.status === "Pending" ? "Demo pending" : domain.status} /></td>
                    <td role="cell" data-label="SSL">—</td>
                    <td role="cell" data-label="Added">{domain.addedAt ? addedDate.format(new Date(domain.addedAt)) : "—"}</td>
                    <td role="cell">
                      <div className={s.domainActions}>
                        <Button onClick={() => setSelectedId(domain.id)} aria-label={`View records for ${domain.name}`}>
                          View records
                        </Button>
                        {canManage && (
                          <Button variant="ghost" aria-label={`Remove ${domain.name}`} onClick={() => setRemoving(domain)}>
                            <Icon name="trash" size={16} />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                <tr role="row">
                  <th role="rowheader" scope="row">{builtInAddress}</th>
                  <td role="cell" data-label="Used for">Website</td>
                  <td role="cell" data-label="Status"><Badge status="Built-in" /></td>
                  <td role="cell" data-label="SSL">{site.protocol === "https:" ? "HTTPS" : "—"}</td>
                  <td role="cell" data-label="Added">—</td>
                  <td role="cell">{copyButton}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Panel>
      ) : (
        <>
          <Panel className={s.domainPanel}>
            <div className={s.empty + " " + s.domainEmpty}>
              <span className={s.emptyIcon}><Icon name="globe" size={24} /></span>
              <h2>Use your own domain</h2>
              <p>Preview how to connect a custom address for your website or newsletter.</p>
              {connectButton}
            </div>
          </Panel>
          <Panel className={s.domainPanel}>
            <div className={s.domainHeading}>
              <h2>Your built-in address</h2>
            </div>
            <div className={s.domainAddress}>{builtInAddress}{copyButton}</div>
          </Panel>
        </>
      )}
      {!failed && setup}
      {canManage && adding && (
        <Modal title="Connect a domain" onClose={() => setAdding(false)}>
          <form onSubmit={add}>
            <Field label="Domain name" hint="Enter the hostname only." error={error}>
              <input name="domain" placeholder="journal.example.com" required maxLength={253} autoCapitalize="none" spellCheck={false} />
            </Field>
            <fieldset className={s.domainPurposes}>
              <legend>What will you use it for?</legend>
              {Object.entries(purposes).map(([purpose, { title, description }]) => (
                <label key={purpose}>
                  <input type="radio" name="purpose" value={purpose} defaultChecked={purpose === "website"} />
                  <span><strong>{title}</strong><small>{description}</small></span>
                </label>
              ))}
            </fieldset>
            <p className={s.domainNote}>Custom domains and DNS checks use sample data in this dashboard session.</p>
            <div className={s.formActions}>
              <Button onClick={() => setAdding(false)}>Cancel</Button>
              <Button type="submit" variant="primary">Continue</Button>
            </div>
          </form>
        </Modal>
      )}
      {canManage && removing && (
        <Modal title="Remove demo domain?" onClose={() => setRemoving(null)}>
          <p className={s.domainNote}>{removing.name} will be removed from this dashboard session.</p>
          <div className={s.formActions}>
            <Button onClick={() => setRemoving(null)}>Cancel</Button>
            <Button variant="danger" onClick={() => {
              setState((state) => ({
                ...state,
                domains: state.domains.filter((domain) =>
                  domain.id !== removing.id || domain.publicationId !== publication.id,
                ),
              }));
              setRemoving(null);
              notify("Demo domain removed.");
            }}>Remove domain</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function DomainSetup({ domain, failed, canManage, onCheck, onVerify, onReset }: {
  domain: Domain;
  failed: boolean;
  canManage: boolean;
  onCheck: () => void;
  onVerify: () => void;
  onReset: () => void;
}) {
  const verified = domain.status === "Demo verified";
  const { records } = purposes[domain.purpose ?? "website"];

  return (
    <Panel className={s.domainPanel}>
      <div className={s.domainHeading}>
        <div>
          <h2>{verified ? "Sample records for " : "Finish setting up "}{domain.name}</h2>
          <p>These sample records illustrate the setup flow for a custom domain.</p>
        </div>
        {canManage && (
          <div className={s.domainActions}>
            {verified ? (
              <Button onClick={onReset}>Reset demo</Button>
            ) : (
              <Button variant="primary" onClick={failed ? onVerify : onCheck}>
                {failed ? "Check again" : "Check demo records"}
              </Button>
            )}
          </div>
        )}
      </div>
      {failed && <p className={s.domainWarning} role="status">Demo check found 1 of {records.length} records.</p>}
      {verified && <p className={s.domainSuccess} role="status">Demo check found all sample records.</p>}
      <div className={s.tableScroll} tabIndex={0} role="region" aria-label="DNS records table">
        <table className={s.table + " " + s.domainRecords} aria-label="Sample DNS records">
          <thead>
            <tr>
              <th scope="col">Type</th>
              <th scope="col">Host</th>
              <th scope="col">{failed ? "What we need" : "Value"}</th>
              {failed && <th scope="col">What we found</th>}
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {records.map(({ type, host, value }, index) => (
              <tr key={host}>
                <td>{type}</td>
                <td><code>{host}</code></td>
                <td><code>{value}</code></td>
                {failed && <td>{index === 0 ? <code>{value}</code> : "No sample record"}</td>}
                <td><Badge status={verified || (failed && index === 0) ? "Found" : failed ? "Missing" : "Unchecked"} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
