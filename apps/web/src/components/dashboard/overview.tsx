"use client";
import Link from "next/link";
import { useState } from "react";
import { useDashboard } from "@/dashboard/store";
import { postEditorHref, usePosts } from "@/dashboard/posts-api";
import type { DashboardTemplate } from "@/dashboard/model";
import { Icon } from "./icon";
import { Badge, Panel, Tabs } from "./ui";
import { TemplateCard, TemplatePreview } from "./templates";
import s from "./dashboard.module.css";
/** "Vs Mar 23 - Apr 22, 2026": the 30 days before the current 30-day period. */
function previousPeriod(today = new Date()) {
  const day = 24 * 60 * 60 * 1000;
  const end = new Date(today.getTime() - 30 * day);
  const start = new Date(end.getTime() - 30 * day);
  const short = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `Vs ${short(start)} - ${short(end)}, ${end.getFullYear()}`;
}
// Each value holds for a stretch, then slopes to the next, like the design's plateaus.
function plateauPath(values: number[], top: number, W: number, H: number) {
  const slot = W / values.length;
  const y = (v: number) => H - (v / top) * H;
  const points = values.flatMap((v, i) => [
    [i * slot + slot * 0.15, y(v)],
    [(i + 1) * slot - slot * 0.15, y(v)],
  ]);
  points[0][0] = 0;
  points[points.length - 1][0] = W;
  const line = points
    .map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`)
    .join(" ");
  return { line, area: `${line} L${W} ${H} L0 ${H} Z` };
}
// Sample trend shapes for the metric cards; real history comes with the analytics API.
const TRENDS = [
  [3, 6, 6, 3, 1, 6, 5, 7, 7, 6, 6, 3, 2],
  [3, 6, 6, 3, 1, 6, 5, 7, 7, 6, 6, 3, 2],
  [3, 6, 6, 3, 1, 6, 5, 7, 7, 6, 6, 3, 2],
  [5, 7, 7, 4, 2, 7, 6, 8, 8, 7, 7, 4, 3],
];
function Sparkline({ values, tone, id }: { values: number[]; tone: "up" | "down"; id: string }) {
  const { line, area } = plateauPath(values, Math.max(...values) + 1, 200, 50);
  const color = tone === "up" ? "#3cc768" : "#f26b3a";
  return (
    <svg className={s.sparkline} viewBox="0 0 200 50" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.16" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
export function Metrics({ trends = false }: { trends?: boolean }) {
  const { subscribers, posts, analytics } = useDashboard();
  const rates = posts
    .filter((p) => p.status === "Published" && p.opens !== null)
    .map((p) => p.opens!);
  const average = rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : 0;
  const metrics = [
    {
      label: "Subscribers",
      value: subscribers.length.toLocaleString("en-US"),
      change: analytics.subscriberChange,
    },
    {
      label: "Website Visitors",
      value: analytics.visitors.toLocaleString("en-US"),
      change: analytics.visitorChange,
    },
    {
      label: "Average Open Rate",
      value: average.toFixed(1) + "%",
      change: average ? "+2.4 pts" : "0 pts",
    },
    {
      label: "Average Click Rate",
      value: analytics.clickRate.toFixed(1) + "%",
      change: analytics.clickRate ? "+0.8 pts" : "0 pts",
    },
  ];
  const range = previousPeriod();
  return (
    <div className={s.metrics}>
      {metrics.map((m, i) => (
        <Panel className={s.metric} key={m.label}>
          <p className={s.metricLabel}>{m.label}</p>
          <div className={s.metricValue}>
            {m.value}
            <span>{m.change}</span>
          </div>
          <p className={s.metricFoot}>{range}</p>
          {trends && (
            <Sparkline values={TRENDS[i]} tone={i === 3 ? "down" : "up"} id={"spark" + i} />
          )}
        </Panel>
      ))}
    </div>
  );
}
/** Rounds the axis maximum up to a whole number of steps (e.g. 530 → 600 in steps of 100). */
function axis(max: number) {
  const raw = Math.max(max, 1) / 6;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((m) => m >= raw)!;
  return { step, top: Math.ceil(max / step) * step || step * 6 };
}
const PERIODS = {
  "30d": { scale: 0.1, days: 30 },
  "90d": { scale: 0.3, days: 90 },
  "12m": { scale: 1, days: 365 },
} as const;
type Period = keyof typeof PERIODS;
function GrowthChart() {
  const { analytics } = useDashboard();
  const [period, setPeriod] = useState<Period>("30d");
  const [active, setActive] = useState<number | null>(null);
  const values = analytics.growth.map((n) => Math.round(n * PERIODS[period].scale));
  const n = values.length;
  // One date per point, ending today, spread over the period.
  const dates = values.map((_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - Math.round(((n - 1 - i) * PERIODS[period].days) / Math.max(n - 1, 1)));
    return d;
  });
  const label = (d: Date) =>
    period === "12m"
      ? d.toLocaleDateString("en-US", { month: "short" })
      : d.toLocaleDateString("en-US", { month: "short", day: "2-digit" });
  const { step, top } = axis(Math.max(...values));
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => top - i * step);
  const W = 1000;
  const H = 100;
  const { line, area } = plateauPath(values, top, W, H);
  const y = (v: number) => H - (v / top) * H;
  const shown = values.map((_, i) => i).filter((i) => i % 3 === 1);
  return (
    <Panel className={s.growthPanel}>
      <div className={s.chartHeader}>
        <h2>Subscriber Growth</h2>
        <Tabs
          items={[
            { label: "30d", value: "30d" },
            { label: "90d", value: "90d" },
            { label: "12m", value: "12m" },
          ]}
          value={period}
          onChange={(v) => setPeriod(v as Period)}
        />
      </div>
      <div className={s.chart}>
        <div className={s.chartTicks} aria-hidden="true">
          {ticks.map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
        <div className={s.chartPlot}>
          <div className={s.chartGrid} aria-hidden="true">
            {ticks.map((t) => (
              <i key={t} />
            ))}
          </div>
          <svg
            className={s.chartSvg}
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="growthFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#f26b3a" stopOpacity="0.18" />
                <stop offset="1" stopColor="#f26b3a" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={area} fill="url(#growthFill)" />
            <path
              d={line}
              fill="none"
              stroke="#f26b3a"
              strokeWidth="3"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <div className={s.chartHits}>
            {values.map((v, i) => (
              <button
                type="button"
                key={i}
                aria-label={`${label(dates[i])}: ${v} new subscribers`}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                onMouseEnter={() => setActive(i)}
                onMouseLeave={() => setActive(null)}
              >
                {active === i && (
                  <>
                    <i className={s.chartDot} style={{ top: `${(y(v) / H) * 100}%` }} />
                    <span className={s.chartTooltip} style={{ top: `${(y(v) / H) * 100}%` }}>
                      <strong>
                        {dates[i].toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </strong>
                      +{v} subscribers
                    </span>
                  </>
                )}
              </button>
            ))}
          </div>
        </div>
        <div className={s.chartLabels} aria-hidden="true">
          {values.map((_, i) => (
            <span key={i}>{shown.includes(i) ? label(dates[i]) : ""}</span>
          ))}
        </div>
      </div>
    </Panel>
  );
}
/** The three most recently edited posts, from the API. */
function RecentPosts({ publicationId }: { publicationId: string }) {
  const { load } = usePosts(publicationId);
  if (load.state === "loading") return <p className={s.muted}>Loading posts…</p>;
  if (load.state === "error") return <p className={s.muted}>{load.message}</p>;
  if (!load.rows.length) return <p className={s.muted}>Your first story starts in Posts.</p>;
  return load.rows.slice(0, 3).map((p) => (
    <a href={postEditorHref(publicationId, p.id)} className={s.recentPost} key={p.id}>
      <div>
        <strong>{p.title}</strong>
        <small>{p.note || p.post.byline || "Live"}</small>
      </div>
      <Badge status={p.status} />
    </a>
  ));
}
export function OverviewScreen() {
  const { publication, templates, domains, activity } = useDashboard();
  const [preview, setPreview] = useState<DashboardTemplate | null>(null);
  const cards = templates.filter((t) => !t.publicationId && t.kind !== "Newsletter").slice(0, 3);
  const setup = [
    {
      title: "Create Your Publication",
      subtitle: "Set Up Your Newsletter Identity.",
      icon: "check",
      done: true,
      href: "/dashboard/settings",
    },
    {
      title: "Pick A Website Template",
      subtitle: "Choose A Design For Your Website.",
      icon: "check",
      done: true,
      href: "/dashboard/web-templates",
    },
    {
      title: "Connect Your Domain",
      subtitle: "Personalize Your Website Address",
      icon: "globe",
      done: domains.some((d) => d.status === "Demo verified"),
      href: "/dashboard/domains",
    },
    {
      title: "Import Subscribers",
      subtitle: "Add Your Existing Audience",
      icon: "users",
      done: activity.some((a) => a.text.startsWith("Imported ")),
      href: "/dashboard/subscribers",
    },
  ];
  return (
    <>
      <Metrics />
      <div className={s.overviewGrid}>
        <GrowthChart />
        <Panel className={s.setupPanel}>
          <div className={s.setupHead}>
            <h2>Get set up</h2>
            <p>Complete Your Publication Setup</p>
          </div>
          <div className={s.setupList}>
            {setup.map((item) => (
              <Link href={item.href} className={s.setupItem} key={item.title}>
                <span className={s.setupIcon} data-done={item.done}>
                  <Icon name={item.done ? "checkbox" : item.icon} size={20} />
                </span>
                <div>
                  <strong>{item.title}</strong>
                  <small>{item.subtitle}</small>
                </div>
                {!item.done && (
                  <span className={s.setupGo}>
                    <Icon name="chevron" size={14} />
                  </span>
                )}
              </Link>
            ))}
          </div>
        </Panel>
      </div>
      <section>
        <div className={s.sectionHeader}>
          <h2>Templates</h2>
          <Link href="/dashboard/web-templates">
            Explore all
            <Icon name="arrow" size={13} />
          </Link>
        </div>
        <div className={s.templateGrid}>
          {cards.map((t) => (
            <TemplateCard key={t.id} template={t} onPreview={() => setPreview(t)} />
          ))}
        </div>
      </section>
      <div className={s.bottomGrid}>
        <Panel className={s.panelPadded}>
          <div className={s.sectionHeader}>
            <h2>Recent posts</h2>
            <Link href="/dashboard/posts">
              View all
              <Icon name="arrow" size={13} />
            </Link>
          </div>
          <RecentPosts publicationId={publication.id} />
        </Panel>
        <Panel className={s.panelPadded}>
          <div className={s.sectionHeader}>
            <h2>Recent activity</h2>
            <Icon name="clock" size={16} />
          </div>
          <div className={s.activityList}>
            {activity.length ? (
              activity.slice(0, 3).map((a) => (
                <div className={s.activityItem} key={a.id}>
                  <span className={s.activityDot} />
                  <div>
                    <p>{a.text}</p>
                    <small>{a.time}</small>
                  </div>
                </div>
              ))
            ) : (
              <p className={s.muted}>Your publication’s activity will appear here.</p>
            )}
          </div>
        </Panel>
      </div>
      {preview && <TemplatePreview template={preview} onClose={() => setPreview(null)} />}
    </>
  );
}
