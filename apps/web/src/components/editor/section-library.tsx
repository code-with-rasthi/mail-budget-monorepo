/* Preset thumbnails are bundled assets, intentionally loaded without an image optimizer. */
/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import { useWebsiteTemplate } from "./website-template-context";
import styles from "./section-library.module.css";

export function SectionLibrary({
  location,
  initial,
  onClose,
  onApply,
}: {
  location: string;
  initial?: string;
  onClose: () => void;
  onApply: (id: string) => void;
}) {
  const design = useWebsiteTemplate();
  const sectionCatalog = design?.sections ?? [];
  const categories = [
    "All sections",
    "Layouts",
    ...new Set(sectionCatalog.map((item) => item.category)),
  ];
  const dialog = useRef<HTMLDialogElement>(null);
  const [category, setCategory] = useState("All sections");
  const [search, setSearch] = useState("");
  const [choice, setChoice] = useState(initial ?? "");
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const previous = document.activeElement;
    const element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  const query = search.trim().toLowerCase();
  const items = sectionCatalog.filter(
    (item) =>
      (category === "All sections" || item.category === category) &&
      `${item.name} ${item.description} ${item.category}`.toLowerCase().includes(query),
  );
  const empty =
    (category === "All sections" || category === "Layouts") &&
    "empty section blank layout".includes(query);
  const activePreview = sectionCatalog.find((item) => item.id === preview);
  const selectedName =
    choice === "empty" ? "Empty section" : sectionCatalog.find((item) => item.id === choice)?.name;
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="section-library-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <header className={styles.header}>
        <div>
          <h2 id="section-library-title">
            {activePreview ? activePreview.name : "Section library"}
          </h2>
          <p>{location}</p>
        </div>
        <div className={styles.headerActions}>
          {activePreview && (
            <button type="button" onClick={() => setPreview(null)}>
              ← Back to library
            </button>
          )}
          <button
            type="button"
            className={styles.close}
            aria-label="Close section library"
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </header>
      {activePreview ? (
        <div className={styles.largePreview}>
          <img src={activePreview.preview} alt={`${activePreview.name} enlarged preview`} />
        </div>
      ) : (
        <div className={styles.body}>
          <nav className={styles.categories} aria-label="Section categories">
            {categories.map((item) => (
              <button
                type="button"
                key={item}
                aria-pressed={category === item}
                onClick={() => setCategory(item)}
              >
                {item}
              </button>
            ))}
          </nav>
          <div className={styles.libraryContent}>
            <div className={styles.libraryIntro}>
              <div>
                <h3>Start with a section</h3>
                <p>Choose a blank section or an editable {design?.name ?? "website"} design.</p>
              </div>
              <input
                aria-label="Search sections"
                placeholder="Search sections…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <div className={styles.grid}>
              {empty && (
                <article className={`${styles.card} ${choice === "empty" ? styles.selected : ""}`}>
                  <button
                    type="button"
                    className={styles.choose}
                    aria-pressed={choice === "empty"}
                    onClick={() => {
                      setChoice("empty");
                      setError("");
                    }}
                  >
                    <div className={styles.emptyPreview}>
                      <span>＋</span>
                      <span>Build from scratch</span>
                    </div>
                    <div className={styles.caption}>
                      <strong>Empty section</strong>
                      <small>Add your own elements and styling.</small>
                    </div>
                  </button>
                </article>
              )}
              {items.map((item) => (
                <article
                  key={item.id}
                  className={`${styles.card} ${choice === item.id ? styles.selected : ""}`}
                >
                  <button
                    type="button"
                    className={styles.choose}
                    aria-label={`Choose ${item.name}`}
                    aria-pressed={choice === item.id}
                    onClick={() => {
                      setChoice(item.id);
                      setError("");
                    }}
                  >
                    <div className={styles.thumbnail}>
                      <img
                        src={item.preview}
                        alt={`${item.name} preview`}
                        loading="lazy"
                        decoding="async"
                      />
                    </div>
                    <div className={styles.caption}>
                      <strong>{item.name}</strong>
                      <small>{item.description}</small>
                    </div>
                  </button>
                  <div className={styles.cardFooter}>
                    <span>{item.category}</span>
                    <button
                      type="button"
                      aria-label={`Preview ${item.name}`}
                      onClick={() => {
                        setChoice(item.id);
                        setPreview(item.id);
                      }}
                    >
                      Preview ↗
                    </button>
                  </div>
                </article>
              ))}
            </div>
            {!empty && !items.length && (
              <p className={styles.noResults}>No sections match this search.</p>
            )}
          </div>
        </div>
      )}
      <footer className={styles.footer}>
        <div>
          {error ? (
            <span role="alert" className={styles.error}>
              {error}
            </span>
          ) : (
            <span>
              {selectedName ? `Selected: ${selectedName}` : "Select one section to continue."}
            </span>
          )}
        </div>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className={styles.apply}
          disabled={!choice}
          onClick={() => {
            try {
              onApply(choice);
            } catch (failure) {
              setError(
                failure instanceof Error ? failure.message : "The section could not be added.",
              );
            }
          }}
        >
          Add section
        </button>
      </footer>
    </dialog>
  );
}
