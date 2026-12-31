"use client";
import { useState } from "react";
import { createPortal } from "react-dom";
import type { ArticleDocument, AuthorProfile } from "./model";
import { resolveAuthors, selectArticleAuthors } from "./authors";
import { PublicationImagePicker } from "./publication-image-picker";
import { AuthorAvatar } from "./author-avatar";
import { EditorDialog } from "../components/editor/editor-dialog";
import shell from "../components/editor/editor-shell.module.css";
import styles from "./author-picker.module.css";

export function AuthorPicker({
  article,
  profiles,
  disabled,
  onChange,
  onSave,
  remotePublicationId,
}: {
  article: ArticleDocument;
  profiles: AuthorProfile[];
  disabled: boolean;
  onChange: (article: ArticleDocument) => void;
  onSave: (profile: AuthorProfile) => void | Promise<void>;
  remotePublicationId?: string;
}) {
  const [manage, setManage] = useState(false);
  const [error, setError] = useState("");
  const available = profiles.filter((p) => p.publicationId === article.publicationId);
  const selected = resolveAuthors(article, available);
  const ids = selected.map((p) => p.id);
  function change(next: string[]) {
    try {
      onChange(selectArticleAuthors(article, next, available));
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Authors could not be saved.");
    }
  }
  return (
    <fieldset className={styles.picker} disabled={disabled}>
      <legend>Authors</legend>
      <div className={styles.selected}>
        {selected.map((profile, index) => (
          <div key={profile.id}>
            <AuthorAvatar key={`${profile.id}:${profile.avatarUrl}`} profile={profile} size={26} />
            <span>{profile.displayName}</span>
            <button
              type="button"
              aria-label={`Move ${profile.displayName} earlier`}
              disabled={index === 0}
              onClick={() => {
                const next = [...ids];
                [next[index - 1], next[index]] = [next[index], next[index - 1]];
                change(next);
              }}
            >
              ↑
            </button>
            <button
              type="button"
              aria-label={`Remove ${profile.displayName}`}
              onClick={() => change(ids.filter((id) => id !== profile.id))}
            >
              ×
            </button>
          </div>
        ))}
      </div>
      <select
        aria-label="Add an author"
        value=""
        onChange={(event) => event.target.value && change([...ids, event.target.value])}
        disabled={disabled || ids.length >= 10}
      >
        <option value="">Add an author…</option>
        {available
          .filter((p) => !ids.includes(p.id))
          .map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.displayName}
            </option>
          ))}
      </select>
      <button type="button" onClick={() => setManage(true)}>
        Manage authors
      </button>
      {!ids.length && <small>Select at least one author before publishing.</small>}
      {error && <p role="alert">{error}</p>}
      {/* Outside the settings panel, so the panel's field and button styles don't reach it. */}
      {manage && createPortal(
        <AuthorManager
          profiles={available.filter((profile) => profile.editable !== false)}
          publicationId={article.publicationId}
          onSave={onSave}
          remotePublicationId={remotePublicationId}
          onClose={() => setManage(false)}
        />,
        document.body,
      )}
    </fieldset>
  );
}
function AuthorManager({
  profiles,
  publicationId,
  onSave,
  onClose,
  remotePublicationId,
}: {
  profiles: AuthorProfile[];
  publicationId: string;
  onSave: (profile: AuthorProfile) => void | Promise<void>;
  remotePublicationId?: string;
  onClose: () => void;
}) {
  const blank = (): AuthorProfile => ({
    id: `author-${crypto.randomUUID()}`,
    publicationId,
    displayName: "",
    avatarUrl: "",
    bio: "",
  });
  const [profile, setProfile] = useState<AuthorProfile>(() => profiles[0] ?? blank());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  return (
    <EditorDialog title="Author profiles" subtitle="Public bylines for this publication." className={styles.manager}
      busy={saving} onClose={onClose}>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (saving) return;
          setSaving(true);
          setError("");
          try {
            await onSave({
              ...profile,
              displayName: profile.displayName.trim(),
              avatarUrl: profile.avatarUrl.trim(),
              bio: profile.bio.trim(),
            });
            onClose();
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : "Profile could not be saved.");
          } finally {
            setSaving(false);
          }
        }}
      >
        <label>
          Profile
          <select
            aria-label="Choose author profile"
            value={profiles.some((p) => p.id === profile.id) ? profile.id : "new"}
            onChange={(event) => {
              setProfile(profiles.find((p) => p.id === event.target.value) ?? blank());
              setError("");
            }}
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.displayName}
              </option>
            ))}
            <option value="new">Create new author</option>
          </select>
        </label>
        <label>
          Display name
          <input
            required
            maxLength={100}
            value={profile.displayName}
            onChange={(event) => setProfile({ ...profile, displayName: event.target.value })}
          />
        </label>
        {remotePublicationId ? (
          <PublicationImagePicker
            key={profile.id}
            publicationId={remotePublicationId}
            src={profile.avatarUrl}
            onSelect={(asset) => setProfile((current) => ({
              ...current,
              avatarAssetId: asset?.id ?? null,
              avatarUrl: asset?.url ?? "",
            }))}
          />
        ) : (
          <label>
            Profile image URL
            <input
              placeholder="https://… or /templates/…"
              maxLength={2048}
              value={profile.avatarUrl}
              onChange={(event) => setProfile({ ...profile, avatarUrl: event.target.value })}
            />
          </label>
        )}
        <small>Leave empty to show initials.</small>
        <label>
          Bio
          <textarea
            maxLength={1000}
            value={profile.bio}
            onChange={(event) => setProfile({ ...profile, bio: event.target.value })}
          />
        </label>
        <div>
          <AuthorAvatar key={`${profile.id}:${profile.avatarUrl}`} profile={profile} size={42} />
        </div>
        {error && <p role="alert">{error}</p>}
        <div className={shell.pageDialogActions}>
          <button type="button" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className={shell.pagePrimary} disabled={saving}>
            {saving ? "Saving…" : "Save profile"}
          </button>
        </div>
      </form>
    </EditorDialog>
  );
}
