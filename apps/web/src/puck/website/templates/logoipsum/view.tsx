"use client";

import { useState } from "react";
import Link from "next/link";
import { Render } from "@puckeditor/core";
import { websiteConfig } from "../../config";
import { WebsiteEnvironmentContext } from "../../environment";
import { logoipsumTemplate } from "./template";
import styles from "./view.module.css";

const home = structuredClone(logoipsumTemplate.pages[0].data);
const parts = structuredClone(logoipsumTemplate.parts);
const widths = { desktop: "100%", tablet: "768px", mobile: "375px" };

export function LogoipsumView() {
  const [device, setDevice] = useState<keyof typeof widths>("desktop");
  const [notice, setNotice] = useState("");
  return (
    <>
      <header className={styles.toolbar}>
        <div className={styles.title}>
          <Link href="/">← Budgetly</Link>
          <strong>Logoipsum template preview</strong>
          <span>Header, hero and shared footer</span>
        </div>
        <nav aria-label="Logoipsum preview controls">
          {(["desktop", "tablet", "mobile"] as const).map((item) => (
            <button
              key={item}
              type="button"
              aria-label={`${item} template preview`}
              aria-pressed={device === item}
              onClick={() => setDevice(item)}
            >
              {item.charAt(0).toUpperCase() + item.slice(1)}
            </button>
          ))}
          <Link href="/editor">Open editor ↗</Link>
        </nav>
      </header>
      {notice && (
        <div className={styles.notice} role="status">
          <span>{notice}</span>
          <button type="button" aria-label="Dismiss preview notice" onClick={() => setNotice("")}>
            ×
          </button>
        </div>
      )}
      <div className={styles.stage}>
        <main
          className={styles.canvas}
          style={{ width: widths[device] }}
          aria-label="Logoipsum default template preview"
        >
          <WebsiteEnvironmentContext.Provider
            value={{
              articles: [],
              publicationId: "logoipsum-preview",
              editing: false,
              pagePath: "/",
              pages: logoipsumTemplate.pages,
              parts,
              onNavigate: (href) => {
                if (href === "/") {
                  window.scrollTo({
                    top: 0,
                    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
                      ? "instant"
                      : "smooth",
                  });
                  return true;
                }
                if (href.startsWith("/") && !href.startsWith("//")) {
                  setNotice("This page will be added in the next Logoipsum template steps.");
                  return true;
                }
                return false;
              },
            }}
          >
            <Render config={websiteConfig} data={home} />
          </WebsiteEnvironmentContext.Provider>
        </main>
      </div>
    </>
  );
}
