"use client";
import { useEffect, useRef, useState } from "react";
import { WebsiteRender } from "@/puck/website/render";
import { websiteConfig } from "../../config";
import { WebsiteEnvironmentContext } from "../../environment";
import { standaloneSections } from "../../section-library";
import { cloudlineSectionCatalog as sectionCatalog } from "./section-catalog";
import { cloudlinePresets } from "./document";
import { DEMO_PUBLICATION_ID } from "@/content/demo/articles";
import { sharedDemoArticles } from "../../article-source";
import websiteStyles from "../../website-blocks.module.css";

/** A clean rendering surface for recapturing the section-library thumbnails. */
export function SectionPresetPreview({ presetId }: { presetId: string }) {
  const canvas = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  const preset = cloudlinePresets.find((item) => item.id === presetId)!;
  const content = standaloneSections(preset.blocks);
  function stopMotion(items: typeof content) {
    for (const item of items) {
      item.props.style = { ...item.props.style, animation: "none" };
      if (item.props.carousel) item.props.carousel = { ...item.props.carousel, autoplay: false };
      if (Array.isArray(item.props.content)) stopMotion(item.props.content);
    }
  }
  stopMotion(content);
  useEffect(() => {
    const resize = () =>
      setScale(
        Math.min(
          1,
          (window.innerWidth - 64) / 1120,
          (window.innerHeight - 64) / Math.max(1, canvas.current?.offsetHeight ?? 1),
        ),
      );
    const observer = new ResizeObserver(resize);
    if (canvas.current) observer.observe(canvas.current);
    window.addEventListener("resize", resize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, []);
  return (
    <main
      data-section-preview={presetId}
      style={{
        minHeight: "100dvh",
        background: "#E9EDF2",
        display: "grid",
        placeItems: "center",
        padding: 32,
        colorScheme: "light",
      }}
    >
      <style>{"body:has([data-section-preview]) nextjs-portal { display: none; }"}</style>
      <nav
        aria-label="Section previews"
        style={{
          position: "fixed",
          left: 16,
          top: 10,
          display: "flex",
          gap: 14,
          font: "12px Arial, sans-serif",
          color: "#53677F",
        }}
      >
        {sectionCatalog.map((item) => (
          <a
            key={item.id}
            href={`/templates/cloudline/sections/${item.id}`}
            aria-current={item.id === presetId ? "page" : undefined}
          >
            {item.name}
          </a>
        ))}
      </nav>
      <div style={{ zoom: scale, boxShadow: "0 0 0 1px #D8DEE7" }}>
        <div
          ref={canvas}
          className={websiteStyles.page}
          style={{ width: 1120, minHeight: 0, padding: 0, background: "#FFFFFF" }}
        >
          <WebsiteEnvironmentContext.Provider
            value={{ articles: sharedDemoArticles, publicationId: DEMO_PUBLICATION_ID, editing: false }}
          >
            <WebsiteRender
              config={websiteConfig}
              data={{
                root: {
                  props: {
                    partOnly: true,
                    title: preset.name,
                    contentWidth: 1120,
                    gutter: 24,
                    background: "#FFFFFF",
                  },
                },
                content,
              }}
            />
          </WebsiteEnvironmentContext.Provider>
        </div>
      </div>
    </main>
  );
}
