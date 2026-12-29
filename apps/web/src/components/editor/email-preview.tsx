"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { NewsletterData } from "@/puck/newsletter/model";
import type { EmailFooterPublication } from "@/puck/newsletter/footer";
import { renderNewsletter } from "@/puck/newsletter/render";
import { withHiddenScrollbars } from "@/lib/preview-scrollbars";
import { EditorIcon } from "./editor-icon";
import styles from "./editor-shell.module.css";
import previewStyles from "./email-preview.module.css";
import { emailPreviewDocument, type EmailPreviewTheme } from "./email-preview-theme";
import type { ArticleDocument, BodyData } from "@/content/model";
import { welcomePersonalization } from "@/content/welcome-email";
import { articlePreviewRecord } from "@/content/article-record";
import { useContentLibrary } from "@/content/store";
import { FIRST_NAME_SAMPLE, postHasFirstName } from "@/puck/shared/first-name";

export function downloadEmailHtml(html: string) {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "publinn-newsletter.html";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function EmailPreview({
  data,
  onClose,
  article,
  templatePreview,
  publication,
  linkUrl,
  welcomeBody,
  onArticleChange,
  onFixHeader,
  onSendTest,
  showFirstNameSample,
}: {
  data: NewsletterData;
  onClose: () => void;
  article?: ArticleDocument;
  templatePreview?: boolean;
  publication?: EmailFooterPublication;
  /** The page short links start from, as in the sent email. */
  linkUrl?: string;
  welcomeBody?: BodyData;
  onArticleChange?: (id: string) => void;
  onFixHeader?: () => void;
  onSendTest?: () => void;
  showFirstNameSample?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [tab, setTab] = useState<"preview" | "html">("preview");
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const [theme, setTheme] = useState<EmailPreviewTheme>("light");
  const contentState = useContentLibrary();
  const records = contentState?.library.records ?? [];
  const selectedArticle = welcomeBody ? undefined : article ?? records[0]?.draft ?? articlePreviewRecord.draft;
  const baseUrl = typeof window === "undefined" ? undefined : window.location.origin;
  const result = useMemo(
    () => renderNewsletter(data, {
      article: selectedArticle, templatePreview, body: welcomeBody, baseUrl, linkUrl, publication, allowLocalImages: true,
      personalize: welcomeBody ? welcomePersonalization("Sara") : undefined,
    }),
    [data, selectedArticle, templatePreview, welcomeBody, baseUrl, linkUrl, publication],
  );
  const shared = data.content.some((node) => node.type === "EmailArticleBody");
  const preview = useMemo(() => {
    const html = showFirstNameSample && postHasFirstName(selectedArticle?.body, data)
      ? renderNewsletter(data, {
          article: selectedArticle, templatePreview, baseUrl, linkUrl, publication, allowLocalImages: true, firstName: FIRST_NAME_SAMPLE,
        }).html
      : result.html;
    return emailPreviewDocument(html, theme);
  }, [baseUrl, data, linkUrl, publication, result.html, selectedArticle, showFirstNameSample, templatePreview, theme]);
  const subject = result.subject || "Untitled email";
  const sender = publication?.name.trim() || "Your publication";
  useEffect(() => {
    const previous = document.activeElement;
    const element = dialog.current!;
    element.showModal();
    closeButton.current?.focus();
    return () => {
      element.close();
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={styles.emailDialog}
      aria-labelledby="email-preview-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className={onSendTest ? `${styles.previewHeader} ${previewStyles.sendHeader}` : styles.previewHeader}>
        <div>
          <h2 id="email-preview-title">Email preview</h2>
          <p>{subject}</p>
        </div>
        <div className={onSendTest ? `${styles.previewHeaderActions} ${previewStyles.sendHeaderActions}` : styles.previewHeaderActions}>
          {shared && selectedArticle && onArticleChange && records.length > 0 && (
            <select
              aria-label="Preview article"
              value={selectedArticle.id}
              onChange={(event) => onArticleChange(event.target.value)}
            >
              {records.map((record) => (
                <option key={record.id} value={record.id}>
                  {record.draft.title}
                </option>
              ))}
            </select>
          )}
          {onSendTest && <button type="button" className={previewStyles.sendTest}
            onClick={() => { onClose(); onSendTest(); }}><EditorIcon name="send" size={14} /> Send a test</button>}
          <button
            type="button"
            onClick={() => downloadEmailHtml(result.html)}
            disabled={result.issues.length > 0}
            className={styles.exportButton}
          >
            Download HTML
          </button>
          <button
            type="button"
            ref={closeButton}
            aria-label="Close email preview"
            className={styles.closePreview}
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </header>
      <div className={styles.previewTabs}>
        <div role="tablist" aria-label="Email preview view">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "preview"}
            aria-controls="email-preview-content"
            onClick={() => setTab("preview")}
          >
            Preview
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "html"}
            aria-controls="email-preview-content"
            onClick={() => setTab("html")}
          >
            HTML source
          </button>
        </div>
        {tab === "preview" && (
          <div className={previewStyles.switches}>
          <div className={styles.deviceSwitch} role="group" aria-label="Preview device">
            <button
              type="button"
              aria-label="Desktop email preview"
              aria-pressed={device === "desktop"}
              onClick={() => setDevice("desktop")}
            >
              <EditorIcon name="desktop" size={15} />
            </button>
            <button
              type="button"
              aria-label="Phone email preview"
              aria-pressed={device === "phone"}
              onClick={() => setDevice("phone")}
            >
              <EditorIcon name="phone" size={15} />
            </button>
          </div>
          <div className={styles.deviceSwitch} role="group" aria-label="Preview appearance">
            <button type="button" aria-label="Light mode" aria-pressed={theme === "light"} onClick={() => setTheme("light")}>
              <EditorIcon name="sun" size={15} />
            </button>
            <button type="button" aria-label="Dark mode" aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}>
              <EditorIcon name="moon" size={15} />
            </button>
          </div>
          </div>
        )}
      </div>
      {result.issues.length > 0 && (
        <div className={styles.exportIssues} role="alert">
          <strong>Before exporting</strong>
          <ul>
            {result.issues.map((issue, index) => (
              <li key={`${issue.blockId}-${index}`}>{issue.message}</li>
            ))}
          </ul>
        </div>
      )}
      <div
        id="email-preview-content"
        className={styles.previewContent}
        role="tabpanel"
        aria-label={tab === "preview" ? "Rendered email" : "Email HTML source"}
      >
        {tab === "html" ? (
          <textarea
            aria-label="Email HTML source"
            className={styles.htmlSource}
            readOnly
            value={result.html}
            spellCheck={false}
          />
        ) : (
          <div className={previewStyles.stage} data-device={device} data-theme={theme}>
            <div className={previewStyles.device}>
              {device === "phone" && <header className={previewStyles.message}>
                <strong>{subject}</strong>
                <div className={previewStyles.sender}>
                  <span aria-hidden="true">{sender.slice(0, 1).toUpperCase()}</span>
                  <div><b>{sender}</b><small>To me</small></div>
                </div>
              </header>}
              <iframe title="Email HTML preview" sandbox="" referrerPolicy="no-referrer"
                className={styles.emailFrame} srcDoc={withHiddenScrollbars(preview.html)} />
            </div>
            {theme === "dark" && <aside className={previewStyles.notes}>
              <h3>Good to know</h3>
              <div><strong>Text contrast</strong><p>The preview adjusts text contrast on solid backgrounds.</p></div>
              <div><strong>Images</strong><p>Photos and logos keep their original colors.</p></div>
              {preview.hasLogo && <div><strong>Check your logo</strong><p>Dark artwork can blend into a dark background.</p>
                {preview.hasHeaderLogo && onFixHeader && <button type="button" onClick={() => { onClose(); onFixHeader(); }}>Edit header logo</button>}
              </div>}
            </aside>}
          </div>
        )}
      </div>
      <footer className={styles.previewFoot}>
        HTML preview · Check the exported template in your target email clients before sending.
        Replace the unsubscribe placeholder when sending.
      </footer>
    </dialog>
  );
}
