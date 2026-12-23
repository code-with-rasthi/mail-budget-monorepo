"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useId, useRef, useState, type FormEvent } from "react";
import { useDashboard } from "@/dashboard/store";
import { useSegmentsApi } from "@/dashboard/segment-source";
import {
  changeSegmentMembers,
  deleteSegment,
  getSegment,
  getSegmentOptions,
  runSegmentAction,
  type Segment,
} from "@/dashboard/segments-api";
import {
  listDraftsForSegment,
  postEditorHref,
  updatePost,
  type ApiPost,
} from "@/dashboard/posts-api";
import { PostComposer } from "./posts";
import { SubscriberExportDialog } from "./subscriber-transfers";
import {
  errorMessage,
  number,
  positionSegmentPopover,
  segmentPath,
  SegmentProblem,
  useLoad,
} from "./segment-shared";
import { Button, Field, Modal } from "./ui";
import css from "./segments.module.css";
import s from "./dashboard.module.css";

export type SegmentActionName =
  "remove" | "duplicate" | "export" | "tag" | "untag" | "unsubscribe" | "delete" | "email";

export function SegmentAction({
  segment,
  action,
  close,
  refresh,
  removed,
}: {
  segment: Segment;
  action: SegmentActionName;
  close: () => void;
  refresh: () => void;
  removed?: () => void;
}) {
  const { publication, notify } = useDashboard();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tag, setTag] = useState("");
  const count = number(segment._count.members);
  if (action === "export")
    return (
      <SubscriberExportDialog
        publication={publication}
        filters={{ segmentId: segment.id }}
        segment={{ name: segment.name, count: segment._count.members }}
        close={close}
        canExportRecords
        notify={notify}
      />
    );
  if (action === "email") return <EmailSegment segment={segment} close={close} />;
  const choice = {
    remove: {
      title: "Delete " + segment.name + "?",
      detail:
        "All " + count + " readers stay in your publication. Sent email history is preserved.",
      label: "Delete segment",
    },
    duplicate: {
      title: "Duplicate " + segment.name + "?",
      detail: "Copy this segment and its rules. You can edit the copy any time.",
      label: "Duplicate",
    },
    tag: {
      title: "Add a tag to " + count + " readers",
      detail: "Tags help you find these readers again.",
      label: "Add tag",
    },
    untag: {
      title: "Remove a tag from " + count + " readers",
      detail: "Enter the tag to remove from these readers.",
      label: "Remove tag",
    },
    unsubscribe: {
      title: "Unsubscribe " + count + " readers?",
      detail: "Active readers in this segment will stop receiving this publication’s emails.",
      label: "Unsubscribe readers",
    },
    delete: {
      title: "Delete " + count + " subscriber records?",
      detail:
        "This permanently deletes these subscribers and their membership and engagement records.",
      label: "Delete subscriber records",
    },
  }[action];
  const tagAction = action === "tag" || action === "untag";
  const destructive = action === "remove" || action === "delete" || action === "unsubscribe";

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (action === "remove") {
        await deleteSegment(publication.id, segment.id);
        notify("Segment deleted.");
        removed?.();
      } else if (action === "duplicate") {
        await runSegmentAction(publication.id, segment.id, "duplicate");
        notify("Segment copied. Change its name or rules any time.");
      } else {
        const result = await changeSegmentMembers(
          publication.id,
          segment.id,
          action,
          tagAction ? tag.trim() : undefined,
        );
        notify(
          number(result.count) + (result.count === 1 ? " reader updated." : " readers updated."),
        );
      }
      refresh();
      close();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={choice.title}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <form className={css.dialog} onSubmit={(event) => void confirm(event)}>
        <p>{choice.detail}</p>
        {tagAction && <TagField value={tag} change={setTag} adding={action === "tag"} />}
        <SegmentProblem error={error} />
        <div className={s.formActions}>
          <Button disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant={destructive ? "danger" : "primary"}
            disabled={busy || (tagAction && !tag.trim())}
          >
            {busy ? "Working…" : choice.label}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function TagField({
  value,
  change,
  adding,
}: {
  value: string;
  change: (value: string) => void;
  adding: boolean;
}) {
  const { publication } = useDashboard();
  const load = useCallback(() => getSegmentOptions(publication.id), [publication.id]);
  const options = useLoad(load);
  return (
    <>
      <Field label={adding ? "Pick a tag or enter a new tag" : "Tag"}>
        <input
          list="segment-tags"
          maxLength={80}
          value={value}
          required
          onChange={(event) => change(event.target.value)}
        />
      </Field>
      <datalist id="segment-tags">
        {options.data?.tags.map((tag) => (
          <option key={tag} value={tag} />
        ))}
      </datalist>
    </>
  );
}

function EmailSegment({ segment, close }: { segment: Segment; close: () => void }) {
  const { publication } = useDashboard();
  const router = useRouter();
  const [mode, setMode] = useState<"new" | "draft">();
  const [draft, setDraft] = useState("");
  const [items, setItems] = useState<ApiPost[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(
    () => getSegment(publication.id, segment.id),
    [publication.id, segment.id],
  );
  const overview = useLoad(load);
  if (mode === "new") return <PostComposer onClose={close} segment={segment} />;

  async function chooseDraft() {
    setMode("draft");
    setError("");
    setItems(undefined);
    try {
      setItems(await listDraftsForSegment(publication.id));
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }
  async function openDraft() {
    const post = items?.find(({ id }) => id === draft);
    if (!post || busy) return;
    setBusy(true);
    setError("");
    try {
      await updatePost(publication.id, post, {
        sendEmail: true,
        emailAudience: "EVERYONE",
        emailIncludeSegments: [segment.id],
        emailExcludeSegments: [],
      });
      router.push(postEditorHref(publication.id, post.id));
    } catch (reason) {
      setError(errorMessage(reason));
      setBusy(false);
    }
  }
  return (
    <Modal
      title={"Email " + segment.name}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <div className={css.dialog}>
        {overview.data && (
          <p>
            {number(overview.data.active)} eligible {useSegmentsApi ? "" : "sample "}
            {overview.data.active === 1 ? "reader" : "readers"}
          </p>
        )}
        {!overview.data && !overview.error && <p role="status">Counting readers…</p>}
        <SegmentProblem error={overview.error} retry={overview.refresh} />
        {mode === "draft" ? (
          <>
            <Field label="Saved draft">
              <select
                value={draft}
                disabled={busy || !items?.length}
                onChange={(event) => setDraft(event.target.value)}
              >
                <option value="">{items ? "Choose a draft" : "Loading drafts…"}</option>
                {items?.map(({ id, title }) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
            </Field>
            {items?.length === 0 && <p>No saved drafts.</p>}
            <SegmentProblem error={error} retry={items ? undefined : () => void chooseDraft()} />
            <div className={s.formActions}>
              <Button disabled={busy} onClick={() => setMode(undefined)}>
                Back
              </Button>
              <Button variant="primary" disabled={busy || !draft} onClick={() => void openDraft()}>
                Open draft
              </Button>
            </div>
          </>
        ) : (
          <div className={css.presets}>
            <button className={css.preset} type="button" onClick={() => setMode("new")}>
              <strong>Write a new post</strong>
              <span>Start fresh with this segment already picked.</span>
            </button>
            <button className={css.preset} type="button" onClick={() => void chooseDraft()}>
              <strong>Use a draft</strong>
              <span>Set this segment as the draft’s email audience.</span>
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function SegmentMenu({
  segment,
  select,
  row = false,
}: {
  segment: Segment;
  select: (action: SegmentActionName) => void;
  row?: boolean;
}) {
  const id = segmentPath + "/" + segment.id;
  const menuId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        onClick={(event) => {
          trigger.current = event.currentTarget;
        }}
        popoverTarget={menuId}
        aria-label={row ? "More actions for " + segment.name : undefined}
      >
        {row ? "⋯" : "Bulk actions"}
      </Button>
      <div
        id={menuId}
        className={css.menuItems}
        popover="auto"
        onToggle={(event) => positionSegmentPopover(event.currentTarget, trigger.current)}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest("a, button")) event.currentTarget.hidePopover();
        }}
      >
        {row && (
          <>
            <Link href={id}>See readers</Link>
            <Link href={id + "?configure=1"}>
              {segment.type === "MANUAL" ? "Configure" : "Edit rules"}
            </Link>
          </>
        )}
        <button type="button" onClick={() => select("tag")}>
          Add a tag
        </button>
        {!row && (
          <button type="button" onClick={() => select("untag")}>
            Remove a tag
          </button>
        )}
        <button type="button" onClick={() => select("duplicate")}>
          Duplicate
        </button>
        {row && (
          <>
            <button type="button" onClick={() => select("export")}>
              Export
            </button>
          </>
        )}
        {!row && (
          <>
            <button type="button" onClick={() => select("unsubscribe")}>
              Unsubscribe readers
            </button>
            <button type="button" onClick={() => select("delete")}>
              Delete subscriber records
            </button>
          </>
        )}
        <button type="button" onClick={() => select("remove")}>
          {row ? "Delete" : "Delete segment"}
        </button>
      </div>
    </>
  );
}
