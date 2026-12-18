"use client";
import Link from "next/link";
import { useState } from "react";
import { useDashboard } from "@/dashboard/store";
import { DEFAULT_EMAIL_TEMPLATE_ID } from "@/dashboard/data";
import { formatDate } from "@/dashboard/model";
import { postEditorHref, usePosts } from "@/dashboard/posts-api";
import { publicationPostsHref } from "@/lib/editor-routes";
import { Icon } from "./icon";
import { Badge, Button, DemoNote, Empty, Field, Modal, PageIntro, Panel } from "./ui";
import { TemplateVisual } from "./templates";
import s from "./dashboard.module.css";
export function EmailScreen() {
  const { state, publication, templates, notify } = useDashboard();
  const { load } = usePosts(publication.id);
  const [test, setTest] = useState(false);
  const selected =
    templates.find((t) => t.id === state.selectedEmail[publication.id]) ??
    templates.find((t) => t.id === DEFAULT_EMAIL_TEMPLATE_ID)!;
  const emails = load.state === "ready" ? load.rows.filter((post) => post.post.sendEmail) : [];
  return (
    <>
      <PageIntro description="Good stories deserve a place in the inbox. Plan your next edition.">
        <Button onClick={() => setTest(true)}>
          <Icon name="mail" size={14} />
          Preview a test send
        </Button>
        <Link href={publicationPostsHref()} className={s.button + " " + s.primary}>
          Open publication posts
          <Icon name="external" size={14} />
        </Link>
      </PageIntro>
      <div className={s.summaryCards}>
        {[
          { label: "Published editions", status: "Published", icon: "mail" },
          { label: "Scheduled editions", status: "Scheduled", icon: "clock" },
        ].map((m) => (
          <Panel className={s.summaryCard} key={m.label}>
            <div>
              <p>{m.label}</p>
              <strong>{load.state === "ready" ? emails.filter((post) => post.status === m.status).length : "—"}</strong>
            </div>
            <span className={s.softIcon}>
              <Icon name={m.icon} />
            </span>
          </Panel>
        ))}
      </div>
      <Panel className={s.emailFeature}>
        <div>
          <p className={s.eyebrow}>Your signature style</p>
          <h2>
            A familiar hello.
            <br />
            Every single edition.
          </h2>
          <p>
            Your selected email design is <strong>{selected.name}</strong>. Keep your readers coming
            back with thoughtful stories and a consistent look.
          </p>
          <Link href="/dashboard/email-templates" className={s.button + " " + s.secondary}>
            Explore email templates
            <Icon name="arrow" size={14} />
          </Link>
        </div>
        <TemplateVisual template={selected} />
      </Panel>
      <div className={s.bottomGrid}>
        <Panel className={s.panelPadded}>
          <div className={s.sectionHeader}>
            <h2>Recent & upcoming editions</h2>
            <Link href="/dashboard/posts">
              All posts
              <Icon name="arrow" size={13} />
            </Link>
          </div>
          {emails.length ? (
            emails.slice(0, 5).map((p) => (
              <div className={s.recentPost} key={p.id}>
                <div>
                  <a className={s.textLink} href={postEditorHref(publication.id, p.id)}>{p.title}</a>
                  <small>{formatDate(p.date)}</small>
                </div>
                <div className={s.actions}>
                  <Badge status={p.status} />
                </div>
              </div>
            ))
          ) : load.state === "loading" ? (
            <p role="status">Loading editions…</p>
          ) : load.state === "error" ? (
            <p role="status">{load.message}</p>
          ) : (
            <Empty title="No editions yet" description="Create a post and choose the email channel." />
          )}
        </Panel>
        <Panel className={s.panelPadded}>
          <div className={s.sectionHeader}>
            <h2>Sender details</h2>
            <Icon name="settings" size={17} />
          </div>
          <div className={s.preferenceRow}>
            <div>
              <strong>From name</strong>
              <p>{publication.sender}</p>
            </div>
          </div>
          <div className={s.preferenceRow}>
            <div>
              <strong>Reply-to address</strong>
              <p>{publication.replyTo}</p>
            </div>
          </div>
          <p className={s.demoNote}>Sender verification and email delivery are not connected.</p>
          <Link href="/dashboard/settings" className={s.textLink} style={{ marginTop: 18 }}>
            Edit publication settings
            <Icon name="arrow" size={13} />
          </Link>
        </Panel>
      </div>
      <DemoNote>
        Email delivery and open-rate tracking are pending.
      </DemoNote>
      {test && (
        <Modal title="Preview a test send" onClose={() => setTest(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const address = String(new FormData(e.currentTarget).get("email")).trim();
              notify("Demo test preview prepared for " + address + ". No email was sent.");
              setTest(false);
            }}
          >
            <p className={s.info}>
              Review a sample test-send workflow. Delivery is not connected; submitting this form
              will show a local confirmation.
            </p>
            <Field label="Test recipient">
              <input type="email" name="email" required placeholder="you@example.com" />
            </Field>
            <Field label="Template">
              <input readOnly value={selected.name} />
            </Field>
            <div className={s.formActions}>
              <Button onClick={() => setTest(false)}>Cancel</Button>
              <Button type="submit" variant="primary">
                Simulate test preview
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
