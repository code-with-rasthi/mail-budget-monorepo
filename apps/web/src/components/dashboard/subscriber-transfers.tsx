"use client";

import { useEffect, useState } from "react";
import { can } from "@/dashboard/access";
import { useAccount } from "@/dashboard/account";
import {
  commitSubscriberTransfer, exportSubscriberTransfer, inspectSubscriberCsv,
  listSubscriberTransfers, previewSubscriberTransfer,
  type ExportCursor, type TransferExport, type TransferField, type TransferFormat, type TransferInput,
  type TransferIssue, type TransferMapping, type TransferMode, type TransferPreview,
  type TransferReceipt, type TransferResult,
} from "@/dashboard/subscriber-transfers-api";
import { transferIssueLabel } from "@/dashboard/transfer-issues";
import { api, ApiError, type Me } from "@/lib/api";
import { slugify } from "@/lib/publication";
import { otherAccountMessage, signInAgainHref } from "@/lib/sign-in-again";
import { PlanLocked, usePublinnPlan } from "./publinn-plan";
import { Button, Field, Modal } from "./ui";
import s from "./dashboard.module.css";
import segmentStyles from "./segments.module.css";
import styles from "./subscriber-transfers.module.css";

type Publication = { id: string; name: string; slug: string; permissions?: string[] };
type Inspection = Awaited<ReturnType<typeof inspectSubscriberCsv>>;
type Problem = { message: string; signIn: boolean };

const formatLabels = { generic: "Generic CSV", beehiiv: "beehiiv" };
const fieldLabels: Record<TransferField, string> = {
  email: "Email address", name: "Name", status: "Status", tier: "Tier",
  subscribedAt: "Original signup date", source: "Original source", suppression: "Suppression",
};
function problem(reason: unknown, fallback: string): Problem {
  return {
    message: reason instanceof Error ? reason.message : fallback,
    signIn: reason instanceof ApiError && ["transfer_sign_in_required", otherAccount].includes(reason.code),
  };
}

const otherAccount = "other_account";
/** Stops a transfer that would run as whoever signed in from another tab. */
function useSameAccount() {
  const { me } = useAccount();
  return async () => {
    const message = otherAccountMessage(me, await api<Me>("/auth/me"));
    if (message) throw new ApiError(403, otherAccount, message);
  };
}

function TransferError({ error }: { error?: Problem }) {
  if (!error) return null;
  return <p className={s.error} role="alert">{error.message}{error.signIn && (
    <> <a href={signInAgainHref("/dashboard/subscribers")} target="_blank" rel="noopener noreferrer">Sign in in a new tab</a>, then retry here.</>
  )}</p>;
}

function download(csv: string, filename: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Formats({ value, onChange }: { value: TransferFormat; onChange: (value: TransferFormat) => void }) {
  return <Field label="CSV format">
    <select value={value} onChange={(event) => onChange(event.target.value as TransferFormat)}>
      {Object.entries(formatLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select>
  </Field>;
}

function Issues({ items, toSegment }: { items: TransferIssue[]; toSegment: boolean }) {
  const [visible, setVisible] = useState(25);
  if (!items.length) return null;
  return <details className={styles.issues}>
    <summary>Review {items.length.toLocaleString()} skipped rows</summary>
    <ol>
      {items.slice(0, visible).map((issue) => (
        <li key={issue.row}>Data row {issue.row.toLocaleString()} · {transferIssueLabel(issue, toSegment)}</li>
      ))}
    </ol>
    {visible < items.length && <Button onClick={() => setVisible((count) => count + 50)}>Show more rows</Button>}
  </details>;
}

/** How many people didn't fit in the owner's plan. */
function PlanLimit({ transfer: { issues, planLimit }, after }: { transfer: Pick<TransferPreview, "issues" | "planLimit">; after: string }) {
  const count = issues.filter(({ code }) => code === "limit").length;
  if (!count) return null;
  return <PlanLocked message={`${count.toLocaleString()} ${count === 1 ? "person" : "people"} ${after}, because there is no room for them. ${planLimit ?? ""}`} />;
}

export function SubscriberImportDialog({ publication, close, refresh, segment, initialMethod = "csv" }: {
  publication: Publication;
  close: () => void;
  refresh: () => void;
  segment?: { id: string; name: string };
  initialMethod?: "csv" | "paste";
}) {
  const [format, setFormat] = useState<TransferFormat>("generic");
  const [mode, setMode] = useState<TransferMode>("audience");
  const [file, setFile] = useState<File>();
  const [method, setMethod] = useState(initialMethod);
  const [addresses, setAddresses] = useState("");
  const [csv, setCsv] = useState("");
  const [inspection, setInspection] = useState<Inspection>();
  const [mapping, setMapping] = useState<TransferMapping>({});
  const [preview, setPreview] = useState<TransferPreview>();
  const [result, setResult] = useState<TransferResult>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Problem>();
  const checkAccount = useSameAccount();
  const { refresh: refreshPlan } = usePublinnPlan();
  const input: TransferInput = { csv, format: method === "paste" ? "generic" : format, mode, mapping, segmentId: segment?.id };

  async function inspect() {
    if (busy || (method === "csv" ? !file : !addresses.trim())) return;
    setBusy(true);
    setError(undefined);
    try {
      let text: string;
      if (method === "paste") {
        const rows = addresses.trim().split(/[\s,;]+/).map((address) => '"' + address.replaceAll('"', '""') + '"');
        text = ["email", ...rows].join("\n");
      } else {
        if (!file || file.size > 1024 * 1024) throw new Error("Choose a CSV file up to 1 MB.");
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        } catch {
          throw new Error("Save the file as a UTF-8 CSV and try again.");
        }
      }
      const inspected = await inspectSubscriberCsv(publication.id, { csv: text, format: input.format }, segment?.id);
      setCsv(text);
      setMapping(inspected.suggested);
      setInspection(inspected);
    } catch (reason) {
      setError(problem(reason, "Couldn’t read the subscriber CSV."));
    } finally {
      setBusy(false);
    }
  }

  async function review() {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      setPreview(await previewSubscriberTransfer(publication.id, input));
      setConfirmed(false);
    } catch (reason) {
      setError(problem(reason, "Couldn’t preview the subscriber import."));
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!preview || !confirmed || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await checkAccount();
      setResult(await commitSubscriberTransfer(publication.id, preview.id, input));
      setCsv("");
      setFile(undefined);
      setInspection(undefined);
      refresh();
      refreshPlan();
    } catch (reason) {
      setError(problem(reason, "Couldn’t finish the subscriber import."));
    } finally {
      setBusy(false);
    }
  }

  return <Modal title={segment ? "Add subscribers to segment" : mode === "suppression" ? "Import do-not-send list" : "Import subscribers"} wide onClose={() => { if (!busy) close(); }}>
    <div className={styles.body}>
      <p>Destination <strong>{segment?.name ?? publication.name}</strong></p>
      {!inspection && !result && (
        <>
          <fieldset className={s.plainFieldset} disabled={busy}>
            <div className={styles.mapping}>
              {segment && <Field label="Import method"><select value={method} onChange={(event) => setMethod(event.target.value === "paste" ? "paste" : "csv")}><option value="csv">Upload CSV</option><option value="paste">Paste email addresses</option></select></Field>}
              {method === "csv" && <Formats value={format} onChange={setFormat} />}
              {!segment && <Field label="Import type">
                <select value={mode} onChange={(event) => setMode(event.target.value as TransferMode)}>
                  <option value="audience">Add free subscribers</option>
                  {can(publication, "subscribers.suppress") && <option value="suppression">Apply a do-not-send list</option>}
                </select>
              </Field>}
              {method === "csv" ? <Field label="CSV file" hint="UTF-8 CSV, up to 1 MB and 10,000 data rows.">
                <input type="file" accept=".csv,text/csv" onChange={(event) => setFile(event.target.files?.[0])} />
              </Field> : <Field label="Email addresses" hint="Separate each address with a line break or comma.">
                <textarea rows={6} value={addresses} maxLength={1024 * 1024} onChange={(event) => setAddresses(event.target.value)} />
              </Field>}
            </div>
          </fieldset>
          {method === "csv" && format === "beehiiv" && mode === "audience" && (
            <p>In beehiiv, export a segment for this newsletter with Active status and no suppression. <a href="https://www.beehiiv.com/support/article/39295580451095-understanding-your-suppression-list" target="_blank" rel="noopener noreferrer">beehiiv suppression guide</a></p>
          )}
          {mode === "suppression" && <p>Use a separate file of addresses that should stop receiving this newsletter. This can block existing readers and keep new addresses out of future imports.</p>}
          <div className={s.formActions}>
            {method === "csv" && format === "generic" && <Button onClick={() => download(
              mode === "suppression" ? "email\r\n" : "email,name,original_signup_date\r\n",
              "subscriber-import-template.csv",
            )}>Download template</Button>}
            <Button variant="primary" disabled={busy || (method === "csv" ? !file : !addresses.trim())} onClick={() => void inspect()}>{busy ? "Reading…" : "Map columns"}</Button>
          </div>
        </>
      )}
      {inspection && !preview && (
        <>
          <p>{method === "paste" ? "Pasted addresses" : formatLabels[format] + " file"} · {inspection.total.toLocaleString()} data rows. Check the column mappings.</p>
          <fieldset className={s.plainFieldset} disabled={busy}>
            <div className={styles.mapping}>
              {(Object.entries(fieldLabels) as [TransferField, string][]).map(([field, label]) => (
                <Field key={field} label={label}>
                  <select value={mapping[field] ?? ""} onChange={(event) => {
                    const value = event.target.value;
                    setMapping((previous) => ({ ...previous, [field]: value === "" ? undefined : Number(value) }));
                  }}>
                    <option value="">{field === "email" ? "Choose a column" : "Skip this field"}</option>
                    {inspection.columns.map((column, index) => (
                      <option value={index} key={index}>{column || "Unnamed"} · Column {index + 1}</option>
                    ))}
                  </select>
                </Field>
              ))}
            </div>
          </fieldset>
          <div className={s.tableScroll + " " + styles.sample}>
            <table className={s.table} aria-label="Sample CSV rows">
              <thead><tr>{inspection.columns.map((column, index) => <th key={index} scope="col">{column || "Unnamed"}</th>)}</tr></thead>
              <tbody>{inspection.sample.map((row, index) => (
                <tr key={index}>{inspection.columns.map((_, column) => <td key={column}>{row[column]}</td>)}</tr>
              ))}</tbody>
            </table>
          </div>
          <div className={s.formActions}>
            <Button disabled={busy} onClick={() => { setInspection(undefined); setCsv(""); setFile(undefined); setError(undefined); }}>Change file</Button>
            <Button variant="primary" disabled={mapping.email === undefined || busy} onClick={() => void review()}>{busy ? "Checking…" : "Preview import"}</Button>
          </div>
        </>
      )}
      {preview && !result && (
        <>
          <dl className={styles.summary}>
            <div><dt>Rows in file</dt><dd>{preview.total.toLocaleString()}</dd></div>
            <div><dt>{mode === "suppression" ? "Ready to block" : "Ready to add"}</dt><dd>{preview.ready.toLocaleString()}</dd></div>
            <div><dt>Skipped</dt><dd>{preview.issues.length.toLocaleString()}</dd></div>
          </dl>
          <PlanLimit transfer={preview} after="won’t be added" />
          <Issues key={preview.id} toSegment={!!segment} items={preview.issues} />
          {preview.ready > 0 && <label className={styles.confirm}>
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} disabled={busy} />
            <span>{mode === "suppression"
              ? "I confirm these addresses should be blocked from receiving this newsletter, including any already active here."
              : input.format === "beehiiv"
                ? "I confirm this is an active, unsuppressed beehiiv segment and these readers opted into this newsletter."
                : "I confirm these readers opted into this newsletter and this file excludes suppressed addresses."}</span>
          </label>}
          <div className={s.formActions}>
            <Button disabled={busy} onClick={() => { setPreview(undefined); setError(undefined); }}>Edit mapping</Button>
            <Button variant="primary" disabled={!confirmed || busy || !preview.ready} onClick={() => void commit()}>
              {busy ? "Applying…" : mode === "suppression" ? "Apply do-not-send list" : "Import subscribers"}
            </Button>
          </div>
        </>
      )}
      {result && (
        <>
          <p role="status"><strong>{result.applied.toLocaleString()}</strong> {mode === "suppression" ? "blocked" : "added"} · {result.skipped.toLocaleString()} skipped.</p>
          <PlanLimit transfer={{ issues: [...(preview?.issues ?? []), ...result.issues], planLimit: result.planLimit ?? preview?.planLimit }} after="weren’t added" />
          <Issues key="result" toSegment={!!segment} items={[...(preview?.issues ?? []), ...result.issues].sort((a, b) => a.row - b.row)} />
          <div className={s.formActions}><Button variant="primary" onClick={close}>Done</Button></div>
        </>
      )}
      <TransferError error={error} />
    </div>
  </Modal>;
}

export function SubscriberExportDialog({ publication, close, filters, canExportRecords, notify, segment }: {
  publication: Publication;
  close: () => void;
  filters: Pick<TransferExport, "ids" | "tier" | "q" | "segmentId">;
  canExportRecords: boolean;
  notify: (message: string) => void;
  segment?: { name: string; count: number };
}) {
  const [format, setFormat] = useState<TransferFormat>("generic");
  const [audience, setAudience] = useState<TransferExport["audience"]>(filters.segmentId && canExportRecords ? "records" : "eligible");
  const [columns, setColumns] = useState<NonNullable<TransferExport["segmentColumns"]>>(["identity", "subscription"]);
  const useSegmentColumns = !!filters.segmentId && format === "generic";
  const [next, setNext] = useState<ExportCursor>();
  const [part, setPart] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Problem>();
  const checkAccount = useSameAccount();

  async function run() {
    if (busy || (useSegmentColumns && !columns.length)) return;
    setBusy(true);
    setError(undefined);
    try {
      await checkAccount();
      const result = await exportSubscriberTransfer(publication.id, { format, audience, ...filters, cursor: next, ...(useSegmentColumns ? { segmentColumns: columns } : {}) });
      const suffix = result.next || next ? "-part-" + part : "";
      const base = segment ? slugify(segment.name) || "segment" : `${publication.slug}-${format === "beehiiv" ? "beehiiv" : audience}-subscribers`;
      const filename = base + suffix + ".csv";
      download(result.csv, filename);
      const detail = segment
        ? `${result.count.toLocaleString()} ${result.count === 1 ? "reader was" : "readers were"} saved to ${filename}.`
        : result.count.toLocaleString() + " subscribers exported.";
      notify(detail +
        (result.omitted ? " " + result.omitted.toLocaleString() + " addresses could not be exported safely." : ""));
      if (result.next) {
        setNext(result.next);
        setPart((value) => value + 1);
      } else {
        close();
      }
    } catch (reason) {
      setError(problem(reason, "Couldn’t export subscribers."));
    } finally {
      setBusy(false);
    }
  }

  const title = segment ? `Export ${segment.count.toLocaleString()} ${segment.count === 1 ? "reader" : "readers"}` : "Export subscribers";
  return <Modal
    title={title}
    className={segment ? `${segmentStyles.segmentModal} ${styles.segmentExportModal}` : undefined}
    onClose={() => { if (!busy) close(); }}
  >
    <div className={segment ? `${styles.body} ${styles.segmentExportBody}` : styles.body}>
      {segment ? (
        <p className={styles.segmentExportIntro}>You get a CSV file that opens in Excel or Google Sheets.</p>
      ) : (
        <>
          <p><strong>{publication.name}</strong> · {filters.ids ? filters.ids.length + " selected" : filters.tier ?? "All plans"}{filters.q ? " · Search “" + filters.q + "”" : ""}</p>
          <fieldset className={s.plainFieldset} disabled={busy || !!next}>
            <div className={styles.mapping}>
              <Formats value={format} onChange={(value) => { setFormat(value); if (value === "beehiiv") setAudience("eligible"); }} />
              <Field label="Audience">
                <select value={audience} onChange={(event) => setAudience(event.target.value as TransferExport["audience"])}>
                  <option value="eligible">Eligible free subscribers</option>
                  {format === "generic" && canExportRecords && <option value="records">{filters.segmentId ? "All segment members" : "Audience records"}</option>}
                </select>
              </Field>
            </div>
          </fieldset>
        </>
      )}
      {useSegmentColumns && <fieldset className={segment ? styles.segmentExportColumns : styles.mapping} disabled={busy || !!next}>
        <legend>What should be in the file?</legend>
        {([
          ["identity", "Name and email address"],
          ["subscription", "Plan, status and join date"],
          ["activity", "Opens and clicks from the last 30 days"],
        ] as const).map(([value, label]) => <label className={segment ? styles.segmentExportChoice : s.checkLabel} key={value}>
          <input type="checkbox" checked={columns.includes(value)} onChange={(event) => setColumns((current) => event.target.checked ? [...current, value] : current.filter((item) => item !== value))} />
          {label}
        </label>)}
      </fieldset>}
      {(!segment || audience === "eligible") && <p>{audience === "records"
        ? "Includes statuses and addresses that cannot receive email. Use this file for reconciliation."
        : "Includes active free subscribers who are eligible to receive email."}</p>}
      {audience === "eligible" && filters.tier === "PAID" && <p>Select All or Free on the Subscribers page to export the eligible free audience.</p>}
      {next && <p role="status">More subscribers match these filters. Download part {part} to continue.</p>}
      <TransferError error={error} />
      <div className={segment ? `${s.formActions} ${styles.segmentExportActions}` : s.formActions}>
        <Button disabled={busy} onClick={close}>Cancel</Button>
        <Button variant="primary" disabled={busy || (useSegmentColumns && !columns.length) || (audience === "eligible" && filters.tier === "PAID")} onClick={() => void run()}>
          {busy ? "Preparing…" : next ? "Download next CSV" : segment ? "Export file" : "Download CSV"}
        </Button>
      </div>
    </div>
  </Modal>;
}

export function SubscriberTransferHistory({ publication, close }: { publication: Publication; close: () => void }) {
  const [items, setItems] = useState<TransferReceipt[]>();
  const [error, setError] = useState<Problem>();

  useEffect(() => {
    let active = true;
    listSubscriberTransfers(publication.id).then(
      (value) => { if (active) setItems(value); },
      (reason: unknown) => { if (active) setError(problem(reason, "Couldn’t load transfer history.")); },
    );
    return () => { active = false; };
  }, [publication.id]);

  const labels = { audience: "Subscriber import", suppression: "Do-not-send import", export: "Eligible audience export", export_records: "Audience records export" };
  return <Modal title="Transfer history" wide onClose={close}>
    <div className={styles.body}>
      <p><strong>{publication.name}</strong> · Recent completed transfers</p>
      <TransferError error={error} />
      {!items && !error && <p role="status">Loading transfers…</p>}
      {items?.length === 0 && <p>No transfers yet.</p>}
      {!!items?.length && <div className={s.tableScroll}>
        <table className={s.table} aria-label="Completed subscriber transfers">
          <thead><tr><th scope="col">Transfer</th><th scope="col">Format</th><th scope="col">Result</th><th scope="col">Completed</th></tr></thead>
          <tbody>{items.map(({ id, operation, format, result, completedAt }) => <tr key={id}>
            <td>{labels[operation]}</td><td>{formatLabels[format]}</td>
            <td>{result.applied !== undefined
              ? result.applied + " applied · " + (result.skipped ?? 0) + " skipped"
              : (result.count ?? 0) + " exported" + (result.omitted ? " · " + result.omitted + " omitted" : "")}</td>
            <td>{new Date(completedAt).toLocaleString()}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </div>
  </Modal>;
}
