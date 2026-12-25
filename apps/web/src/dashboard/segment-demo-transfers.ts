import { demoEntry, demoExportEntry, demoMembers, demoReaders, readDemo, writeDemo } from "./segment-demo.ts";
import type {
  TransferExport,
  TransferInput,
  TransferIssue,
  TransferMapping,
  TransferPreview,
  TransferResult,
} from "./subscriber-transfers-api";

function parseCsv(csv: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < csv.length; index++) {
    const character = csv[index];
    if (character === '"') {
      if (quoted && csv[index + 1] === '"') {
        value += '"';
        index++;
      } else if (quoted || !value) {
        quoted = !quoted;
      } else {
        throw new Error("Check the CSV for an unexpected quotation mark.");
      }
    } else if (!quoted && (character === "," || character === "\n" || character === "\r")) {
      row.push(value);
      value = "";
      if (character !== ",") {
        if (character === "\r" && csv[index + 1] === "\n") index++;
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else {
      value += character;
    }
  }
  if (quoted) throw new Error("The CSV contains an unfinished quoted field.");
  row.push(value);
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

export function inspectDemoCsv(csv: string) {
  if (new TextEncoder().encode(csv).length > 1024 * 1024)
    throw new Error("Choose a CSV file up to 1 MB.");
  const [columns, ...rows] = parseCsv(csv.replace(/^\uFEFF/, ""));
  if (!columns || !rows.length) throw new Error("Add a header and at least one address.");
  if (rows.length > 10000) throw new Error("Choose a CSV with at most 10,000 data rows.");
  const suggested: TransferMapping = {};
  const aliases: Record<keyof TransferMapping, string[]> = {
    email: ["email", "emailaddress"],
    name: ["name", "fullname"],
    status: ["status", "subscriberstatus"],
    tier: ["tier", "plan"],
    subscribedAt: ["subscribedat", "originalsignupdate", "signupdate"],
    source: ["source", "originalsource"],
    suppression: ["suppression", "suppressed"],
  };
  for (const [field, names] of Object.entries(aliases)) {
    const index = columns.findIndex((column) =>
      names.includes(column.toLowerCase().replace(/[^a-z]/g, "")),
    );
    if (index !== -1) suggested[field as keyof TransferMapping] = index;
  }
  return { columns, rows, suggested, total: rows.length, sample: rows.slice(0, 3) };
}

function reviewImport(publicationId: string, input: TransferInput) {
  const state = readDemo(publicationId);
  const segment = demoEntry(state, input.segmentId ?? "");
  if (segment.type !== "MANUAL" || input.mode !== "audience")
    throw new Error("Choose a Manual segment.");
  const { rows } = inspectDemoCsv(input.csv);
  const existing = new Map(
    demoReaders(publicationId, state).map((reader) => [reader.email.toLowerCase(), reader]),
  );
  const members = new Set(segment.memberIds);
  const seen = new Set<string>();
  const qualified = [];
  const issues: TransferIssue[] = [];
  for (const [index, row] of rows.entries()) {
    const email = (row[input.mapping.email ?? -1] ?? "").trim().toLowerCase();
    const name = (row[input.mapping.name ?? -1] ?? "").trim();
    const status = (row[input.mapping.status ?? -1] ?? "").trim().toLowerCase();
    const suppression = (row[input.mapping.suppression ?? -1] ?? "").trim().toLowerCase();
    const saved = existing.get(email);
    const code =
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254
        ? "invalid"
        : seen.has(email)
          ? "duplicate"
          : saved && (saved.status !== "ACTIVE" || saved.pending)
            ? "blocked"
            : status && !["active", "subscribed"].includes(status)
              ? "excluded"
              : suppression && !["false", "no", "0"].includes(suppression)
                ? "excluded"
                : saved && members.has(saved.id)
                  ? "existing"
                  : null;
    seen.add(email);
    if (code) issues.push({
      row: index + 1,
      code,
      ...(code === "blocked" && saved?.status === "UNSUBSCRIBED" && { reason: "unsubscribed" as const }),
    });
    else qualified.push({ saved, email, name });
  }
  return { state, segment, total: rows.length, qualified, issues };
}

type DemoReceipt = {
  publicationId: string;
  segmentId: string;
  fingerprint: string;
  expires: number;
  approved: Set<string>;
  reportedRows: Set<number>;
  result?: TransferResult;
};
const receipts = new Map<string, DemoReceipt>();

export function previewDemoImport(publicationId: string, input: TransferInput): TransferPreview {
  const { segment, total, qualified, issues } = reviewImport(publicationId, input);
  const now = Date.now();
  for (const [id, receipt] of receipts) {
    if (
      receipt.expires <= now ||
      (receipt.publicationId === publicationId && receipt.segmentId === segment.id)
    )
      receipts.delete(id);
  }
  const id = crypto.randomUUID();
  const expires = now + 30 * 60_000;
  receipts.set(id, {
    publicationId,
    segmentId: segment.id,
    fingerprint: JSON.stringify(input),
    expires,
    approved: new Set(qualified.map(({ email }) => email)),
    reportedRows: new Set(issues.map(({ row }) => row)),
  });
  return { id, expiresAt: new Date(expires).toISOString(), total, ready: qualified.length, issues };
}

export function commitDemoImport(
  publicationId: string,
  id: string,
  input: TransferInput,
): TransferResult {
  const receipt = receipts.get(id);
  if (
    !receipt ||
    receipt.publicationId !== publicationId ||
    receipt.expires <= Date.now() ||
    receipt.fingerprint !== JSON.stringify(input)
  )
    throw new Error("Review the import again.");
  if (receipt.result) return receipt.result;
  const { state, segment, total, qualified, issues } = reviewImport(publicationId, input);
  const approved = qualified.filter(({ email }) => receipt.approved.has(email));
  for (const { saved, name, email } of approved) {
    const readerId = saved?.id ?? crypto.randomUUID();
    if (!saved)
      state.readers[readerId] = {
        id: readerId,
        name: name || null,
        email,
        status: "ACTIVE",
        source: "IMPORT",
        tier: "FREE",
        subscribedAt: new Date().toISOString(),
        tags: [],
        opens: null,
        clicks: null,
        openSample: 0,
        lastActive: null,
      };
    segment.memberIds.push(readerId);
  }
  writeDemo(publicationId, state);
  receipt.result = {
    applied: approved.length,
    skipped: total - approved.length,
    issues: issues.filter(({ row }) => !receipt.reportedRows.has(row)),
  };
  return receipt.result;
}

const quote = (input: string) => {
  const value = /^[\t\r\n]|^\s*[=+@-]/.test(input) ? "'" + input : input;
  return '"' + value.replaceAll('"', '""') + '"';
};

export function exportDemoSegment(publicationId: string, input: TransferExport) {
  const state = readDemo(publicationId);
  const segment = demoExportEntry(state, input.segmentId ?? "");
  const readers = demoMembers(demoReaders(publicationId, state), segment).filter(
    (reader) =>
      input.audience === "records" ||
      (reader.status === "ACTIVE" && !reader.pending && reader.tier === "FREE"),
  );
  const columns = input.segmentColumns ?? ["identity", "subscription"];
  const records = [
    [
      ...(columns.includes("identity") ? ["email", "name"] : []),
      ...(columns.includes("subscription") ? ["tier", "status", "subscribed_at"] : []),
      ...(columns.includes("activity") ? ["opens_30d", "clicks_30d"] : []),
    ],
    ...readers.map((reader) => [
      ...(columns.includes("identity") ? [reader.email, reader.name ?? ""] : []),
      ...(columns.includes("subscription")
        ? [reader.tier, reader.status, reader.subscribedAt]
        : []),
      ...(columns.includes("activity")
        ? [reader.opens?.toString() ?? "", reader.clicks?.toString() ?? ""]
        : []),
    ]),
  ];
  return {
    csv: records.map((row) => row.map(quote).join(",")).join("\r\n") + "\r\n",
    count: readers.length,
    omitted: 0,
    next: null,
  };
}
