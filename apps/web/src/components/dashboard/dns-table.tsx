"use client";
import { useDashboard } from "@/dashboard/store";
import { Icon } from "./icon";
import s from "./dashboard.module.css";

/** DNS records to add at the writer's domain provider, each value with a copy button. */
export function DnsTable({
  records,
}: {
  records: { type: string; name: string; value: string; priority?: number; status?: string }[];
}) {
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
          <span role="cell">
            {r.type}
            {r.priority !== undefined && <small> · priority {r.priority}</small>}
            {r.status === "verified" && <small className={s.dnsFound}> · found</small>}
          </span>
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
