"use client";

import { useState } from "react";
import type { PostCategory } from "./model";
import { MAX_POST_CATEGORIES } from "./post-categories";
import type { CategoryDirectory } from "./store";
import styles from "./newsletter-editor.module.css";

export function CategoryPicker({
  selected, directory, canCreate, disabled, onSelect, onCreate, onRetry,
}: {
  selected: PostCategory[];
  directory?: CategoryDirectory;
  canCreate: boolean;
  disabled: boolean;
  onSelect: (id: string, selected: boolean) => void;
  onCreate: (name: string) => Promise<void>;
  onRetry: () => void;
}) {
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const ready = directory?.state === "ready";
  const creating = ready && directory.creating;
  const atLimit = selected.length >= MAX_POST_CATEGORIES;
  const available = ready
    ? directory.items.filter((category) => !selected.some(({ id }) => id === category.id))
    : [];
  const placeholder = atLimit ? "Category limit reached" : !ready ? "Add a category…" :
    available.length ? "Add a category…" : "No categories to add";

  function select(id: string, selected: boolean) {
    setError("");
    try {
      onSelect(id, selected);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The selection could not be saved.");
    }
  }

  function closeCreate() {
    setShowCreate(false);
    setName("");
    setError("");
  }

  return (
    <fieldset className={styles.categoryPicker} disabled={disabled}>
      <legend>Categories</legend>
      {!!selected.length && (
        <ul className={styles.selectedCategories} aria-label="Selected categories">
          {selected.map((category) => (
            <li key={category.id}>
              <span>{category.name}</span>
              <button type="button" aria-label={`Remove category ${category.name}`}
                disabled={creating} onClick={() => select(category.id, false)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <select
        aria-label="Add a category"
        value=""
        disabled={!available.length || creating || atLimit}
        onChange={(event) => event.target.value && select(event.target.value, true)}
      >
        <option value="">{placeholder}</option>
        {available.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
      <small aria-live="polite">{selected.length} of {MAX_POST_CATEGORIES} selected</small>
      {(!directory || directory.state === "loading") && <small role="status">Loading categories…</small>}
      {directory?.state === "error" && (
        <>
          <small role="alert">{directory.message}</small>
          <button type="button" onClick={onRetry}>Retry categories</button>
        </>
      )}
      {canCreate && ready && (showCreate ? (
        <form
          className={styles.createCategory}
          onSubmit={async (event) => {
            event.preventDefault();
            const value = name.trim();
            if (!value || creating || atLimit) return;
            setError("");
            try {
              await onCreate(value);
              closeCreate();
            } catch (reason) {
              setError(reason instanceof Error ? reason.message : "The category could not be created.");
            }
          }}
        >
          <label>
            Category name
            <input value={name} maxLength={50} required disabled={creating || atLimit}
              onChange={(event) => setName(event.target.value)} />
          </label>
          <div>
            <button type="submit" disabled={!name.trim() || creating || atLimit}>
              {creating ? "Creating…" : "Save category"}
            </button>
            <button type="button" disabled={creating} onClick={closeCreate}>Cancel</button>
          </div>
        </form>
      ) : (
        <button type="button" disabled={atLimit || creating} onClick={() => {
          setError("");
          setShowCreate(true);
        }}>
          Create category
        </button>
      ))}
      {error && <small role="alert">{error}</small>}
    </fieldset>
  );
}
