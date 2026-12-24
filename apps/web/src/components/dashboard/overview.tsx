"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { can } from "@/dashboard/access";
import { useDashboard } from "@/dashboard/store";
import { postEditorHref, usePosts } from "@/dashboard/posts-api";
import { emailRate, useEmailSends } from "@/dashboard/email-sends";
import type { DashboardTemplate } from "@/dashboard/model";
import {
  getSubscriberSummary,
  type SignupBucket,
  type SubscriberPeriod,
  type SubscriberSummary,
} from "@/dashboard/subscribers-api";
import { catalogCard, useWebCatalog, useWebsiteOverview } from "@/dashboard/website-api";
import { siteUrl } from "@/lib/publication";
import { Icon } from "./icon";
import { Badge, Panel, Tabs } from "./ui";
import { TemplateCard, TemplatePreview } from "./templates";
import s from "./dashboard.module.css";

type AudienceLoad =
  | { state: "loading" | "restricted" }
  | { state: "error"; message: string }
  | { state: "ready"; data: SubscriberSummary };

export function useAudienceSummary(publicationId: string, canReadAnalytics: boolean) {
  const [load, setLoad] = useState<AudienceLoad>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!canReadAnalytics) return;
    let current = true;
    getSubscriberSummary(publicationId)
      .then((data) => {
        if (current) setLoad({ state: "ready", data });
      })
      .catch((error: Error) => {
        if (current) setLoad({ state: "error", message: error.message });
      });
    return () => {
      current = false;
    };
  }, [publicationId, canReadAnalytics, attempt]);
  return {
    audience: canReadAnalytics ? load : ({ state: "restricted" } as const),
    retry: () => {
      setLoad({ state: "loading" });
      setAttempt((value) => value + 1);
    },
  };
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
export function DashboardMetrics({ audience, showSignupTrend = false }: {
  audience: AudienceLoad;
  showSignupTrend?: boolean;
}) {
  const { publication } = useDashboard();
  const sends = useEmailSends(publication.id);
  const emailNote = !sends
    ? "From your newsletters"
    : sends.length
      ? "Of delivered newsletters"
      : "No newsletters sent yet";
  const signupCounts = audience.state === "ready" ? audience.data.growth["30d"].map(({ count }) => count) : [];
  const trend = showSignupTrend && signupCounts.some((count) => count > 0)
    ? plateauPath(signupCounts, Math.max(...signupCounts), 300, 44)
    : null;
  const metrics = [
    {
      label: "Subscribers",
      value: audience.state === "ready" ? audience.data.active.toLocaleString("en-US") : "—",
      description:
        audience.state === "loading"
          ? "Loading subscribers…"
          : audience.state === "restricted"
            ? "Audience analytics are restricted"
            : audience.state === "error"
              ? "Subscriber data unavailable"
              : "Active subscribers",
    },
    { label: "Website Visitors", value: "—", description: "Visitor tracking pending" },
    { label: "Average Open Rate", value: emailRate(sends, "openCount"), description: emailNote },
    { label: "Average Click Rate", value: emailRate(sends, "clickCount"), description: emailNote },
  ];
  return (
    <div className={s.metrics}>
      {metrics.map(({ label, value, description }) => (
        <Panel className={s.metric} key={label}>
          <p className={s.metricLabel}>{label}</p>
          <div className={s.metricValue}>
            {label === "Subscribers" && audience.state === "loading" ? (
              <span className={s.metricSkeleton} aria-hidden="true" />
            ) : value}
          </div>
          <p className={s.metricFoot}>{description}</p>
          {label === "Subscribers" && trend && (
            <svg
              className={s.subscriberTrend}
              viewBox="0 -2 300 48"
              preserveAspectRatio="none"
              role="img"
              aria-label="New signups over the last 30 days"
            >
              <path d={trend.area} fill="var(--dashboard-success-soft)" />
              <path d={trend.line} fill="none" stroke="var(--dashboard-success)" vectorEffect="non-scaling-stroke" />
            </svg>
          )}
        </Panel>
      ))}
    </div>
  );
}

/** Rounds the axis maximum up to a whole number of steps (e.g. 530 → 600 in steps of 100). */
function axis(max: number) {
  const raw = Math.max(max / 6, 1);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((m) => m >= raw)!;
  return { step, top: Math.ceil(max / step) * step || step * 6 };
}
const periodTabs: { value: SubscriberPeriod; label: string }[] = [
  { value: "30d", label: "1m" },
  { value: "90d", label: "3m" },
  { value: "12m", label: "12m" },
];
const dateLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "2-digit",
});
const monthLabel = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short" });
const fullDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
  year: "numeric",
});
const asUtcDate = (day: string) => new Date(day + "T00:00:00Z");
const millisecondsPerDay = 86_400_000;
const growthLabelCount = 12;

function GrowthChart({ audience, retry, canManageSubscribers }: {
  audience: AudienceLoad;
  retry: () => void;
  canManageSubscribers: boolean;
}) {
  const [period, setPeriod] = useState<SubscriberPeriod>("30d");
  const buckets = audience.state === "ready" ? audience.data.growth[period] : [];
  const emptyPublication = audience.state === "ready" && audience.data.total === 0;

  return (
    <Panel className={s.growthPanel}>
      <div className={s.chartHeader}>
        <h2>Subscriber Growth</h2>
        {audience.state === "ready" && !emptyPublication && (
          <Tabs
            items={periodTabs}
            value={period}
            onChange={(value) => setPeriod(value as SubscriberPeriod)}
          />
        )}
      </div>
      {!emptyPublication && buckets.length > 0 ? (
        <GrowthPlot key={period} buckets={buckets} period={period} />
      ) : audience.state === "loading" ? (
        <div className={s.chartSkeleton} role="status">
          <span className={s.srOnly}>Loading subscriber growth…</span>
        </div>
      ) : audience.state === "restricted" ? (
        <p className={s.chartMessage}>Audience analytics are restricted.</p>
      ) : (
        <div className={s.growthState}>
          <div className={s.growthArt} aria-hidden="true">
            {audience.state === "error" ? <Icon name="posts" size={44} /> : <><i /><i /><i /><i /></>}
          </div>
          {audience.state === "error" ? (
            <>
              <h3>We couldn’t load this chart</h3>
              <p role="status">Try again to reload subscriber growth.</p>
              <button type="button" onClick={retry} className={s.growthAction}>Try again</button>
            </>
          ) : (
            <>
              <h3>No growth to show yet</h3>
              <p role="status">
                {emptyPublication
                  ? "This chart starts when your first subscriber joins."
                  : "No new subscribers joined in this period."}
              </p>
              {emptyPublication && canManageSubscribers && (
                <Link href="/dashboard/subscribers" className={s.growthAction}>View subscribers</Link>
              )}
            </>
          )}
        </div>
      )}
    </Panel>
  );
}

function GrowthPlot({ buckets, period }: { buckets: SignupBucket[]; period: SubscriberPeriod }) {
  const [active, setActive] = useState<number | null>(null);
  const values = buckets.map(({ count }) => count);
  const { step, top } = axis(Math.max(...values));
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => top - i * step);
  const W = 1000;
  const H = 100;
  const { line, area } = plateauPath(values, top, W, H);
  const y = (v: number) => H - (v / top) * H;
  const labelFormat = period === "12m" ? monthLabel : dateLabel;
  const labels = Array.from({ length: growthLabelCount }, (_, index) => {
    // Each axis tick takes its date from the same horizontal position as the plotted data.
    const position = (index + 0.5) * buckets.length / growthLabelCount;
    const bucketIndex = Math.floor(position);
    const { start, end } = buckets[bucketIndex];
    const date = asUtcDate(start);
    const daysInBucket = (asUtcDate(end).getTime() - date.getTime()) / millisecondsPerDay + 1;
    const dayOffset = Math.floor((position - bucketIndex) * daysInBucket);
    date.setUTCDate(date.getUTCDate() + dayOffset);
    return labelFormat.format(date);
  });
  return (
    <>
      <div className={s.chart}>
        <div className={s.chartTicks} aria-hidden="true">
          {ticks.map((t) => (
            <span key={t}>{String(t).padStart(2, "0")}</span>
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
                <stop offset="0" stopColor="var(--dashboard-accent)" stopOpacity="0.18" />
                <stop offset="1" stopColor="var(--dashboard-accent)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={area} fill="url(#growthFill)" />
            <path
              d={line}
              fill="none"
              stroke="var(--dashboard-accent)"
              strokeWidth="3"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <div className={s.chartHits}>
            {buckets.map(({ start, end, count }, i) => {
              const startDate = asUtcDate(start);
              const endDate = asUtcDate(end);
              const range =
                start === end
                  ? fullDate.format(startDate)
                  : fullDate.formatRange(startDate, endDate);
              const signupLabel = count === 1 ? "1 new subscriber" : count + " new subscribers";
              return (
                <button
                  type="button"
                  key={start}
                  aria-label={`${range}: ${signupLabel}`}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  onMouseEnter={() => setActive(i)}
                  onMouseLeave={() => setActive(null)}
                >
                  {active === i && (
                    <>
                      <i className={s.chartDot} style={{ top: `${(y(count) / H) * 100}%` }} />
                      <span className={s.chartTooltip} style={{ top: `${(y(count) / H) * 100}%` }}>
                        <strong>{range}</strong>
                        {signupLabel}
                      </span>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <div className={s.chartLabels} aria-hidden="true">
          {labels.map((label, index) => (
            <div className={s.chartLabelSlot} key={index}>
              <span>{label}</span>
            </div>
          ))}
        </div>
      </div>
    </>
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
/** What was written and done lately; all a contributor sees on the dashboard. */
function RecentPanels() {
  const { publication, activity } = useDashboard();
  return (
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
  );
}
export function OverviewScreen() {
  const { publication } = useDashboard();
  return can(publication, "analytics.read") ? <FullOverview /> : <RecentPanels />;
}

function FullOverview() {
  const { publication, templates } = useDashboard();
  const website = useWebsiteOverview(publication.id).load;
  const catalog = useWebCatalog();
  const { audience, retry } = useAudienceSummary(
    publication.id,
    publication.permissions?.includes("analytics.read") ?? true,
  );
  const [preview, setPreview] = useState<DashboardTemplate | null>(null);
  const site = website.state === "ready" ? website.value : null;
  const cards =
    catalog.state === "ready"
      ? catalog.value.map((template) => catalogCard(template, templates)).slice(0, 3)
      : [];
  const setup = [
    {
      title: "Create Your Publication",
      subtitle: "Set up your newsletter identity.",
      icon: "check",
      done: true, // The dashboard requires completed onboarding for the selected publication.
      href: "/dashboard/settings",
    },
    {
      title: "Pick A Website Template",
      subtitle: site?.template?.name ?? "Choose a design for your website.",
      icon: "template",
      done: website.state === "ready" ? !!site?.template : null,
      href: "/dashboard/web-templates",
    },
    {
      title: "Publish Your Website",
      subtitle: site?.published
        ? "Your website is live."
        : "Make your website available to readers.",
      icon: "globe",
      done: website.state === "ready" ? !!site?.published : null,
      href: site?.published ? siteUrl(publication.slug) : "/dashboard/website",
    },
    {
      title: "Get Your First Subscriber",
      subtitle: "Share your published site to start growing your audience.",
      icon: "users",
      done: audience.state === "ready" ? audience.data.total > 0 : null,
      href:
        publication.permissions?.includes("subscribers.manage") &&
        audience.state === "ready" &&
        audience.data.total > 0
          ? "/dashboard/subscribers"
          : "/dashboard/website",
    },
  ];
  const completed = setup.filter((item) => item.done).length;
  return (
    <>
      <DashboardMetrics audience={audience} />
      <div className={s.overviewGrid}>
        <GrowthChart
          audience={audience}
          retry={retry}
          canManageSubscribers={publication.permissions?.includes("subscribers.manage") ?? true}
        />
        <Panel className={s.setupPanel}>
          <div className={s.setupHead}>
            <h2>Get set up</h2>
            <p>{completed} of {setup.length} tasks done</p>
            <progress
              className={s.setupProgress}
              value={completed}
              max={setup.length}
              aria-label="Publication setup progress"
            />
          </div>
          {website.state === "error" && (
            <p className={s.muted}>Website setup status could not be loaded.</p>
          )}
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
                {item.done === false && (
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
        {catalog.state === "loading" && <p className={s.muted}>Loading website templates…</p>}
        {catalog.state === "error" && <p className={s.muted}>{catalog.message}</p>}
        {catalog.state === "ready" && !cards.length && (
          <p className={s.muted}>No website templates are available.</p>
        )}
        <div className={s.templateGrid}>
          {cards.map((t) => (
            <TemplateCard
              key={t.id}
              template={t}
              selected={t.id === site?.template?.id}
              onPreview={() => setPreview(t)}
            />
          ))}
        </div>
      </section>
      <RecentPanels />
      {preview && <TemplatePreview template={preview} onClose={() => setPreview(null)} live />}
    </>
  );
}
