"use client";

import type { CSSProperties } from "react";
import type { SegmentMember, SegmentOverview } from "@/dashboard/segments-api";
import { ReaderAvatar } from "./segment-editor";
import { readerTagHue, segmentActivityDate } from "./segment-detail-model";
import { date, number, percent } from "./segment-shared";
import { Badge, Panel } from "./ui";
import css from "./segments.module.css";
import s from "./dashboard.module.css";

const status: Record<SegmentMember["status"], string> = {
  ACTIVE: "Active",
  UNSUBSCRIBED: "Unsubscribed",
  BOUNCED: "Bounced",
  COMPLAINED: "Complained",
  SUPPRESSED: "Suppressed",
};

export function MonthlyReaderChange({ change }: { change?: number | null }) {
  if (change == null) return null;
  return (
    <span className={css.monthlyChange} data-direction={Math.sign(change)}>
      {change > 0 ? "+" : ""}{number(change)} this month
    </span>
  );
}

export function SegmentMetrics({ count, total, monthlyChange, rates }: {
  count: number;
  total?: number;
  monthlyChange?: number | null;
  rates: Partial<Pick<SegmentOverview, "openRate" | "clickRate" | "allReaders">>;
}) {
  return (
    <div className={css.metrics}>
      <Panel className={css.card}>
        <h3>Readers in this segment</h3>
        <strong>{number(count)}</strong>
        <MonthlyReaderChange change={monthlyChange} />
        {total != null && total > 0 && (
          <p className={s.muted}>{percent((count / total) * 100)} of your {number(total)} readers</p>
        )}
      </Panel>
      <RateCard label="Average open rate" rate={rates.openRate ?? null} publicationRate={rates.allReaders?.openRate} />
      <RateCard label="Average click rate" rate={rates.clickRate ?? null} publicationRate={rates.allReaders?.clickRate} />
    </div>
  );
}

function RateCard({
  label,
  rate,
  publicationRate,
}: {
  label: string;
  rate: number | null;
  publicationRate?: number | null;
}) {
  return (
    <Panel className={css.card}>
      <h3>{label}</h3>
      <strong>{percent(rate)}</strong>
      {rate != null && publicationRate != null && (
        <p className={s.muted}>vs. {percent(publicationRate)} for all readers</p>
      )}
    </Panel>
  );
}

export function ReaderTable({ readers }: { readers: SegmentMember[] }) {
  return (
    <div className={css.tableWrap}>
      <table className={s.table}>
        <thead>
          <tr>
            <th className={css.identityColumn}>Reader</th>
            <th>Status</th>
            <th>Clicks</th>
            <th>Emails opened</th>
            <th>Last active</th>
            <th>Tags</th>
          </tr>
        </thead>
        <tbody>
          {readers.map((reader) => (
            <tr key={reader.id}>
              <td>
                <div className={css.readerCell}>
                  <ReaderAvatar reader={reader} />
                  <div>
                    <strong>{reader.name || reader.email}</strong>
                    {reader.name && <span className={css.rowNote}>{reader.email}</span>}
                  </div>
                </div>
              </td>
              <td data-label="Status">
                <Badge status={status[reader.status]} />
              </td>
              <td data-label="Clicks">{reader.clicks == null ? "—" : number(reader.clicks)}</td>
              <td data-label="Emails opened">
                {reader.opens === null
                  ? "—"
                  : number(reader.opens) + " of " + number(reader.openSample)}
              </td>
              <td data-label="Last active">
                {reader.lastActive
                  ? <time dateTime={reader.lastActive} title={date(reader.lastActive)}>{segmentActivityDate(reader.lastActive)}</time>
                  : "—"}
              </td>
              <td data-label="Tags">
                <div className={css.readerTags}>
                  {reader.tags.length ? reader.tags.map((tag) => (
                    <span key={tag} style={{ "--tag-hue": readerTagHue(tag) } as CSSProperties}>{tag}</span>
                  )) : "—"}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
