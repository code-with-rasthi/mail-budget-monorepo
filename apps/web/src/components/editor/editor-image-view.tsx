"use client";

/* eslint-disable @next/next/no-img-element */
import type { CSSProperties, ReactNode } from "react";
import { EditableImage } from "./editor-slots";

export type ImageProps = {
  id: string;
  editing: boolean;
  src: string | null;
  previewSrc?: string;
  loading?: "eager" | "lazy";
  alt: string;
  className?: string;
  style?: CSSProperties;
  fallback?: ReactNode;
  children?: ReactNode;
  renderReplacement?: (replace: (patch: Record<string, unknown>) => boolean, close: () => void) => ReactNode;
  canCrop?: boolean;
};

export function EditorImage({ editing, ...props }: ImageProps) {
  if (editing) return <EditableImage {...props} />;
  if (props.children) return props.children;
  if (!props.src) return props.fallback ?? null;
  return <img src={props.previewSrc ?? props.src} alt={props.alt} className={props.className}
    style={props.style} loading={props.loading} />;
}
