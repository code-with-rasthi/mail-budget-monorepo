"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useId, useRef, useState, type ReactNode } from "react";
import { can } from "@/dashboard/access";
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
  campaignAudienceFor,
  listDraftsForSegment,
  postEditorHref,
  updatePost,
} from "@/dashboard/posts-api";
import { campaignTiers, retargetDraftAudience } from "@/dashboard/campaign-audience-model";
import { bulkActionResult } from "./segment-detail-model";
import { useCampaignAudiencePreview } from "./campaign-audience";
import { SegmentEmailComposer } from "./segment-email-composer";
import { Icon } from "./icon";
import { SubscriberExportDialog } from "./subscriber-transfers";
import {
  errorMessage,
  number,
  positionSegmentPopover,
  segmentNoticeDuration,
  segmentPath,
  SegmentProblem,
  useLoad,
} from "./segment-shared";
import { Button, Field, Modal } from "./ui";
import css from "./segments.module.css";
import s from "./dashboard.module.css";

type BulkActionName = Parameters<typeof bulkActionResult>[0];
export type SegmentActionName =
  "remove" | "duplicate" | "export" | "tag" | "untag" | "unsubscribe" | "delete" | "email";

export function SegmentAction({
  segment,
  action,
  close,
  refresh,
  removed,
  stale = false,
}: {
  segment: Segment;
  action: SegmentActionName;
  close: () => void;
  refresh: () => void;
  removed?: () => void;
  stale?: boolean;
}) {
  const { publication, notify } = useDashboard();
  const publicationId = publication.id;
  const pathname = usePathname();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tag, setTag] = useState("");
  const count = number(segment._count.members);
  const readerScope = `This applies to all current members of ${segment.name}, regardless of your search.`;
  const tagAction = action === "tag" || action === "untag";
  if (action === "export")
    return (
      <SubscriberExportDialog
        publication={publication}
        filters={{ segmentId: segment.id }}
        segment={{ name: segment.name, count: segment._count.members }}
        close={close}
        canExportRecords={can(publication, "subscribers.exportRecords")}
        notify={(detail) => notify("Your file is ready", { publicationId, path: pathname, detail })}
      />
    );
  if (action === "email") return <EmailSegment segment={segment} close={close} />;

  async function confirm(tagValue?: string) {
    const tagName = tagValue?.trim();
    if (busy || stale || (tagAction && !tagName)) return;
    setBusy(true);
    setError("");
    try {
      if (action === "remove") {
        await deleteSegment(publicationId, segment.id);
        notify(`${segment.name} was deleted.`, {
          publicationId,
          path: segmentPath,
          detail: `${count} ${segment._count.members === 1 ? "reader is" : "readers are"} still in your subscribers list.`,
          tone: "orange",
          dismissAfterMs: segmentNoticeDuration,
        });
        removed?.();
      } else if (action === "duplicate") {
        await runSegmentAction(publicationId, segment.id, "duplicate");
        notify("Segment duplicated", {
          publicationId,
          path: pathname,
          detail: "You can change the copy’s name or rules any time.",
        });
      } else {
        const result = await changeSegmentMembers(
          publicationId,
          segment.id,
          action,
          tagName,
        );
        const { message, detail } = bulkActionResult(action as BulkActionName, result.count, tagName);
        notify(message, detail
          ? { publicationId, path: pathname, detail, dismissAfterMs: segmentNoticeDuration }
          : { publicationId });
      }
      refresh();
      close();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  const dismiss = () => { if (!busy) close(); };
  if (action === "tag") {
    return (
      <AddTagDialog
        readerCount={segment._count.members}
        scope={readerScope}
        stale={stale}
        busy={busy}
        error={error}
        close={dismiss}
        submit={(name) => void confirm(name)}
      />
    );
  }
  const choice = {
    remove: {
      title: "Delete " + segment.name + "?",
      detail:
        `${segment._count.members === 1 ? "Its 1 reader stays" : `Its ${count} readers stay`} in your publication, and sent emails keep their history. Any drafts that use this segment will need a new audience.`,
      label: "Delete segment",
    },
    duplicate: {
      title: "Duplicate " + segment.name + "?",
      detail: "Copy this segment and its rules. You can edit the copy any time.",
      label: "Duplicate",
    },
    untag: {
      title: "Remove a tag from " + count + " readers",
      detail: "Enter the tag to remove from these readers.",
      label: "Remove tag",
    },
    unsubscribe: {
      title: "Unsubscribe readers?",
      detail: `This segment has ${count} ${segment._count.members === 1 ? "reader" : "readers"}. Everyone who is still subscribed will stop getting this publication’s emails. Some may already be unsubscribed.`,
      label: "Unsubscribe readers",
    },
    delete: {
      title: `Delete ${count} subscriber ${segment._count.members === 1 ? "record" : "records"}?`,
      detail:
        "This permanently deletes these subscribers and their membership and engagement records.",
      label: "Delete subscriber records",
    },
  }[action];
  const removingTag = action === "untag";
  const destructive = action === "remove" || action === "delete" || action === "unsubscribe";
  return (
    <Modal title={choice.title} onClose={dismiss}>
      <form className={css.dialog} onSubmit={(event) => {
        event.preventDefault();
        void confirm(removingTag ? tag : undefined);
      }}>
        <p>{choice.detail}</p>
        {(removingTag || action === "unsubscribe" || action === "delete") && <p>{readerScope}</p>}
        {stale && <p role="status">Waiting for the segment to refresh…</p>}
        {removingTag && <RemoveTagField value={tag} change={setTag} />}
        <SegmentProblem error={error} />
        <div className={s.formActions}>
          <Button disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant={destructive ? "danger" : "primary"}
            disabled={busy || stale || (removingTag && !tag.trim())}
          >
            {busy ? "Working…" : choice.label}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function AddTagDialog({ readerCount, scope, stale, busy, error, close, submit }: {
  readerCount: number;
  scope: string;
  stale: boolean;
  busy: boolean;
  error: string;
  close: () => void;
  submit: (tag: string) => void;
}) {
  const { publication } = useDashboard();
  const load = useCallback(() => getSegmentOptions(publication.id), [publication.id]);
  const options = useLoad(load);
  const [selectedTag, setSelectedTag] = useState("");
  const [creating, setCreating] = useState(false);
  const [tagName, setTagName] = useState("");
  const nameId = useId();
  const hintId = useId();
  const restoreTriggerFocus = useRef(false);
  const readers = `${number(readerCount)} ${readerCount === 1 ? "reader" : "readers"}`;
  const value = creating ? tagName : selectedTag;

  return (
    <Modal
      title={creating ? "New tag" : `Add a tag to ${readers}`}
      className={`${css.segmentModal} ${css.tagModal}`}
      onClose={close}
    >
      <form className={css.tagForm} onSubmit={(event) => {
        event.preventDefault();
        submit(value);
      }}>
        <p className={css.tagIntro}>{creating
          ? `It will be added to ${readers}.`
          : "Tags are labels that help you find these readers later."}</p>
        <p className={css.tagIntro}>{scope}</p>
        {stale && <p className={css.tagIntro} role="status">Waiting for the segment to refresh…</p>}
        {creating ? (
          <div className={css.tagNameField}>
            <label htmlFor={nameId}>Tag name</label>
            <input
              autoFocus
              autoComplete="off"
              id={nameId}
              name="tagName"
              aria-describedby={hintId}
              maxLength={80}
              value={tagName}
              required
              disabled={busy}
              onChange={(event) => setTagName(event.target.value)}
            />
            <small id={hintId}>Keep it short, like VIP or Book club</small>
          </div>
        ) : (
          <>
            <fieldset className={css.tagChoices} disabled={busy}>
              <legend>Pick a tag</legend>
              <div className={css.tagChoiceList}>
                {options.data?.tags.map((name) => (
                  <label className={css.tagChoice} key={name}>
                    <input
                      className={css.srOnly}
                      type="radio"
                      name="existingTag"
                      value={name}
                      checked={selectedTag === name}
                      onChange={() => setSelectedTag(name)}
                    />
                    {selectedTag === name && <Icon name="check" size={14} />}
                    {name}
                  </label>
                ))}
                <button
                  type="button"
                  className={`${css.tagChoice} ${css.newTagChoice}`}
                  ref={(button) => {
                    if (button && restoreTriggerFocus.current) {
                      restoreTriggerFocus.current = false;
                      button.focus();
                    }
                  }}
                  onClick={() => {
                    setTagName("");
                    setCreating(true);
                  }}
                >
                  <Icon name="plus" size={14} /> New tag
                </button>
              </div>
              {!options.data && !options.error && <p className={css.tagIntro} role="status">Loading tags…</p>}
              <SegmentProblem error={options.error} retry={options.refresh} />
            </fieldset>
            <p className={`${css.emailNote} ${css.tagNote}`}>
              <Icon name="info" size={15} /> Readers don’t see tags. Their other tags stay as they are.
            </p>
          </>
        )}
        <SegmentProblem error={error} />
        <div className={`${s.formActions} ${css.tagActions}`}>
          <Button disabled={busy} onClick={creating ? () => {
            restoreTriggerFocus.current = true;
            setCreating(false);
          } : close}>
            {creating ? "Back" : "Cancel"}
          </Button>
          <Button type="submit" variant="primary" disabled={busy || stale || !value.trim()}>
            {busy ? "Adding…" : creating ? "Create and add" : "Add tag"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function RemoveTagField({
  value,
  change,
}: {
  value: string;
  change: (value: string) => void;
}) {
  const { publication } = useDashboard();
  const load = useCallback(() => getSegmentOptions(publication.id), [publication.id]);
  const options = useLoad(load);
  return (
    <>
      <Field label="Tag">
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
  const [mode, setMode] = useState<"new" | "draft">("new");
  const [writing, setWriting] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(
    () => getSegment(publication.id, segment.id),
    [publication.id, segment.id],
  );
  const overview = useLoad(load);
  const loadDrafts = useCallback(() => listDraftsForSegment(publication.id), [publication.id]);
  const drafts = useLoad(loadDrafts);
  const items = drafts.data;
  const post = items?.find(({ id }) => id === draft);
  const target = post ? retargetDraftAudience(campaignAudienceFor(publication.id, post), segment.id) : null;
  const draftPreview = useCampaignAudiencePreview(publication.id, mode === "draft" ? target : null);
  if (writing) return <SegmentEmailComposer
    publicationId={publication.id} publicationName={publication.name} segment={segment}
    close={close} back={() => setWriting(false)}
  />;

  async function openDraft() {
    if (!post || !target || draftPreview.count === undefined || busy) return;
    setBusy(true);
    setError("");
    try {
      await updatePost(publication.id, post, {
        sendEmail: true,
        emailIncludeSegments: target.emailIncludeSegments,
        emailExcludeSegments: target.emailExcludeSegments,
      });
      window.location.assign(postEditorHref(publication.id, post.id));
    } catch (reason) {
      setError(errorMessage(reason));
      setBusy(false);
    }
  }
  return (
    <Modal
      title={"Email " + segment.name}
      className={`${css.segmentModal} ${css.emailModal}`}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <div className={css.emailDialog}>
        {overview.data && (
          <p className={css.emailCount}>
            {number(overview.data.active)} {useSegmentsApi ? "" : "sample "}
            {overview.data.active === 1 ? "reader" : "readers"}
            {" active in this segment."}
          </p>
        )}
        {!overview.data && !overview.error && <p className={css.emailCount} role="status">Counting readers…</p>}
        <SegmentProblem error={overview.error} retry={overview.refresh} />
        <fieldset className={css.emailChoices} disabled={busy}>
          <legend className={css.srOnly}>Choose what to email</legend>
          <label>
            <input
              type="radio"
              name="segment-email-mode"
              checked={mode === "new"}
              onChange={() => { setMode("new"); setError(""); }}
            />
            <span>
              <strong>Write a new post</strong>
              <small>Start fresh with this segment already picked.</small>
            </span>
          </label>
          <label>
            <input
              type="radio"
              name="segment-email-mode"
              checked={mode === "draft"}
              onChange={() => { setMode("draft"); setError(""); }}
            />
            <span>
              <strong>Use a draft</strong>
              <small>{items?.length === 1 ? "Choose your saved draft." : items?.length
                ? `Choose one of your ${number(items.length)} saved drafts.`
                : "Choose from your saved drafts."}</small>
            </span>
          </label>
        </fieldset>
        {mode === "draft" ? (
          <>
            <Field label="Draft">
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
            {post && !target && <SegmentProblem error={`${segment.name} is excluded from this draft's audience.`} />}
            {target && (
              <p className={css.emailNote}>
                Use {segment.name} as the draft’s only included segment. Use the draft’s plan filter ({campaignTiers[target.audience]}) and exclusions.
                {draftPreview.count !== undefined &&
                  ` ${number(draftPreview.count)} eligible ${useSegmentsApi ? "" : "sample "}${draftPreview.count === 1 ? "reader" : "readers"}.`}
              </p>
            )}
            {target && draftPreview.count === undefined && !draftPreview.error && <p role="status">Counting draft recipients…</p>}
            <SegmentProblem error={draftPreview.error} retry={draftPreview.retry} />
            <SegmentProblem error={drafts.error} retry={drafts.refresh} />
            <SegmentProblem error={error} />
          </>
        ) : null}
        <p className={css.emailNote}>
          <Icon name="info" size={15} />
          Readers who unsubscribed never get this email, even if they match.
        </p>
        <div className={`${s.formActions} ${css.emailDialogActions}`}>
          <Button disabled={busy} onClick={close}>Cancel</Button>
          {mode === "new" ? (
            <Button variant="primary" onClick={() => setWriting(true)}>Start writing</Button>
          ) : (
            <Button variant="primary" disabled={busy || !target || draftPreview.count === undefined} onClick={() => void openDraft()}>
              {busy ? "Opening…" : "Open draft"}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

function ActionPopover({
  label,
  triggerContent,
  disabled,
  children,
}: {
  label: string;
  triggerContent: ReactNode;
  disabled?: boolean;
  children: ReactNode;
}) {
  const menuId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        type="button"
        className={`${s.button} ${s.secondary}`}
        ref={trigger}
        popoverTarget={menuId}
        disabled={disabled}
        aria-label={label}
      >
        {triggerContent}
      </button>
      <div
        id={menuId}
        className={`${css.menuItems} ${css.rowMenu}`}
        popover="auto"
        inert={disabled || undefined}
        onToggle={(event) => positionSegmentPopover(event.currentTarget, trigger.current)}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest("a, button")) event.currentTarget.hidePopover();
        }}
      >
        {children}
      </div>
    </>
  );
}

export function SegmentMenu({
  segment,
  select,
  row = false,
  duplicating = false,
  disabled = false,
}: {
  segment: Segment;
  select: (action: SegmentActionName) => void;
  row?: boolean;
  duplicating?: boolean;
  disabled?: boolean;
}) {
  const { publication } = useDashboard();
  const path = segmentPath + "/" + segment.id;
  return (
    <ActionPopover
      label={row ? "More actions for " + segment.name : "More actions"}
      disabled={disabled || duplicating}
      triggerContent={duplicating ? <span role="status">Duplicating…</span> : <Icon name="more" size={17} />}
    >
      {row && (
        <>
          <Link href={path}><Icon name="eye" size={16} /> See readers</Link>
          <Link href={path + "?configure=1"}><Icon name="edit" size={16} /> Edit</Link>
        </>
      )}
      <button type="button" onClick={() => select("tag")}>
        <Icon name="tag" size={16} /> Add a tag
      </button>
      <button type="button" onClick={() => select("duplicate")}>
        <Icon name="copy" size={16} /> Duplicate
      </button>
      {can(publication, "subscribers.export") && (
        <button type="button" onClick={() => select("export")}>
          <Icon name="download" size={16} /> Export
        </button>
      )}
      <hr />
      <button type="button" className={css.deleteMenuItem} onClick={() => select("remove")}>
        <Icon name="trash" size={16} /> {row ? "Delete" : "Delete segment"}
      </button>
    </ActionPopover>
  );
}

export function SegmentReaderActions({
  select,
  disabled,
}: {
  select: (action: SegmentActionName) => void;
  disabled?: boolean;
}) {
  const { publication } = useDashboard();
  return (
    <ActionPopover
      label="Reader actions"
      triggerContent={<>Reader actions <Icon name="down" size={15} /></>}
      disabled={disabled}
    >
      <button type="button" onClick={() => select("untag")}>
        <Icon name="tag" size={16} /> Remove a tag
      </button>
      {can(publication, "subscribers.remove") && (
        <>
          <hr />
          <button type="button" className={css.deleteMenuItem} onClick={() => select("unsubscribe")}>
            <Icon name="mail" size={16} /> Unsubscribe readers
          </button>
          <button type="button" className={css.deleteMenuItem} onClick={() => select("delete")}>
            <Icon name="trash" size={16} /> Delete subscriber records
          </button>
        </>
      )}
    </ActionPopover>
  );
}
