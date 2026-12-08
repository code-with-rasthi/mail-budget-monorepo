import Link from "next/link";
import { EditorIcon } from "./editor-icon";
import styles from "./editor-shell.module.css";

export function EditorLoading() {
  return (
    <div className={styles.shell} aria-busy="true" aria-label="Loading editor">
      <Link
        href="/"
        className={styles.homeButton}
        aria-label="Back to Budgetly"
      >
        <EditorIcon name="home" />
      </Link>
      <header className={styles.header}>Budgetly Starter</header>
      <div className={styles.publishToolbar}>
        <span>Website editor</span>
      </div>
      <nav className={styles.rail} aria-label="Editor navigation">
        <div className={styles.railTop}>
          {["Pages", "Templates", "Elements", "Texts", "Uploads"].map(
            (name) => (
              <span className={styles.railButton} key={name}>
                {name}
              </span>
            ),
          )}
        </div>
      </nav>
      <aside className={styles.sidebar}>
        <div className={styles.libraryPanel}>
          <h2>Pages</h2>
          <p>Home page</p>
        </div>
      </aside>
      <main className={styles.workspace}>
        <div className={styles.canvasArea}>
          <div className={styles.emptyCanvas}>
            <div className={styles.canvasEmptyState}>
              <h1>Loading your editor…</h1>
              <p>Preparing your page and its building blocks.</p>
            </div>
          </div>
        </div>
      </main>
      <aside className={styles.inspector} aria-label="Styling inspector" />
    </div>
  );
}
