"use client";
import Link from "next/link";
import { useState } from "react";
import { useDashboard } from "@/dashboard/store";
import type { DashboardTemplate } from "@/dashboard/model";
import { Icon } from "./icon";
import { Badge, Panel, Tabs } from "./ui";
import { TemplateCard, TemplatePreview } from "./templates";
import s from "./dashboard.module.css";
export function Metrics() {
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
  return (
    <div className={s.metrics}>
      {metrics.map((m) => (
        <Panel className={s.metric} key={m.label}>
          <p className={s.metricLabel}>{m.label}</p>
          <div className={s.metricValue}>
            {m.value}
            <span>↗ {m.change}</span>
          </div>
          <p className={s.metricFoot}>vs previous period · Sample analytics</p>
        </Panel>
      ))}
    </div>
  );
}
function GrowthChart() {
  const { analytics } = useDashboard();
  const [period, setPeriod] = useState("12m");
  const [active, setActive] = useState(6);
  const monthLabels = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const labels =
    period === "12m"
      ? monthLabels
      : period === "90d"
        ? ["Sep 9", "16", "23", "30", "Oct 7", "14", "21", "28", "Nov 4", "11", "18", "25"]
        : ["Nov 9", "12", "15", "18", "21", "24", "27", "30", "Dec 3", "5", "7", "9"];
  const values = analytics.growth.map((n) =>
    Math.round(n * (period === "12m" ? 1 : period === "90d" ? 0.3 : 0.1)),
  );
  const max = Math.max(...values, 1);
  return (
    <Panel className={s.growthPanel}>
      <div className={s.chartHeader}>
        <div>
          <h2>Subscriber Growth</h2>
          <div className={s.chartLegend}>
            <span>
              <i />
              This Period
            </span>
            <span>
              <i />
              Previous Period
            </span>
          </div>
        </div>
        <Tabs
          items={[
            { label: "30d", value: "30d" },
            { label: "90d", value: "90d" },
            { label: "12m", value: "12m" },
          ]}
          value={period}
          onChange={setPeriod}
        />
      </div>
      <div className={s.chart}>
        <div className={s.chartGrid} aria-hidden="true">
          {[
            { at: 15, label: String(max) },
            { at: 39.5, label: String(Math.round(max / 2)) },
            { at: 64, label: "0" },
            { at: 88.5, label: "Prev." },
          ].map((tick) => (
            <span key={tick.at} style={{ top: tick.at + "%" }}>
              <em>{tick.label}</em>
            </span>
          ))}
        </div>
        <div className={s.bars}>
          {values.map((v, i) => (
            <div className={s.barColumn} key={i}>
              <button
                type="button"
                aria-label={
                  labels[i] +
                  ": " +
                  v +
                  " new subscribers; " +
                  Math.round(v * 0.7) +
                  " previous period"
                }
                onFocus={() => setActive(i)}
                onMouseEnter={() => setActive(i)}
                onClick={() => setActive(i)}
              >
                <span className={s.barCurrent} style={{ height: (v / max) * 49 + "%" }} />
                <span className={s.barPrevious} style={{ height: (v / max) * 34.3 + "%" }} />
              </button>
              <small>{labels[i]}</small>
              {active === i && (
                <div className={s.chartTooltip}>
                  <strong>{period === "12m" ? monthLabels[i] + " 2026" : labels[i]}</strong>
                  <p>
                    New readers <span>+{v}</span>
                  </p>
                  <p>
                    Previous <span>+{Math.round(v * 0.7)}</span>
                  </p>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </Panel>
  );
}
export function OverviewScreen() {
  const { publication, templates, posts, domains, activity } = useDashboard();
  const [category, setCategory] = useState("All");
  const [preview, setPreview] = useState<DashboardTemplate | null>(null);
  const cards = templates
    .filter(
      (t) =>
        !t.publicationId && (category === "All" ? t.kind !== "Newsletter" : t.kind === category),
    )
    .slice(0, 3);
  const setup = [
    {
      title: "Create Your Publication",
      subtitle: "Set up your newsletter’s identity",
      icon: "check",
      done: true,
      href: "/dashboard/settings",
    },
    {
      title: "Pick A Website Template",
      subtitle: "Choose a design for your website",
      icon: "check",
      done: true,
      href: "/dashboard/web-templates",
    },
    {
      title: "Connect Your Domain",
      subtitle: "Personalize your website address",
      icon: "globe",
      done: domains.some((d) => d.status === "Demo verified"),
      href: "/dashboard/domains",
    },
    {
      title: "Import Subscribers",
      subtitle: "Add your first audience members",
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
          <h2>Get set up</h2>
          <p>Complete Your Publication Setup</p>
          <div className={s.setupList}>
            {setup.map((item) => (
              <Link href={item.href} className={s.setupItem} key={item.title}>
                <span className={s.setupIcon} data-done={item.done}>
                  <Icon name={item.done ? "check" : item.icon} size={17} />
                </span>
                <div>
                  <strong>{item.title}</strong>
                  <small>{item.subtitle}</small>
                </div>
                <Icon name="chevron" size={13} />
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
        <div className={s.accentTabs}>
          <Tabs
            items={["All", "Newsletter", "Blog", "Web"].map((v) => ({ value: v, label: v }))}
            value={category}
            onChange={setCategory}
          />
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
          {posts.length ? (
            posts.slice(0, 3).map((p) => (
              <Link href="/dashboard/posts" className={s.recentPost} key={p.id}>
                <div>
                  <strong>{p.title}</strong>
                  <small>
                    {publication.name} · {p.audience}
                  </small>
                </div>
                <Badge status={p.status} />
              </Link>
            ))
          ) : (
            <p className={s.muted}>Your first story starts in Posts.</p>
          )}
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
