"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  adjustCrop,
  cropPixels,
  FULL_CROP,
  isFullCrop,
  type CropHandle,
  type CropRect,
  type ImageCrop,
} from "@/puck/shared/image-crop";
import { readLocalImage, useEditorMedia } from "./editor-media";
import { ImageDialog } from "./image-dialog";
import shell from "./editor-shell.module.css";
import styles from "./image-tools.module.css";

const handles = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
const handleLabels = {
  nw: "Top left",
  n: "Top",
  ne: "Top right",
  e: "Right",
  se: "Bottom right",
  s: "Bottom",
  sw: "Bottom left",
  w: "Left",
};

async function rasterCrop(image: HTMLImageElement, rect: CropRect, limit: number): Promise<File> {
  const pixels = cropPixels(rect, image.naturalWidth, image.naturalHeight);
  const canvas = document.createElement("canvas");
  const jpeg = /(?:\.jpe?g(?:[?#]|$)|^data:image\/jpeg;)/i.test(image.src);
  const mime = jpeg ? "image/jpeg" : "image/png";
  let scale = Math.min(1, 4096 / Math.max(pixels.width, pixels.height));
  // Respect the existing upload limits while retaining the crop's proportions.
  for (let attempt = 0; attempt < 8; attempt++) {
    canvas.width = Math.max(1, Math.round(pixels.width * scale));
    canvas.height = Math.max(1, Math.round(pixels.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image cropping is unavailable in this browser.");
    context.drawImage(
      image,
      pixels.x,
      pixels.y,
      pixels.width,
      pixels.height,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, 0.92));
    if (!blob) throw new Error("The cropped image could not be created.");
    if (blob.size <= limit)
      return new File([blob], `cropped-picture.${jpeg ? "jpg" : "png"}`, { type: blob.type });
    scale *= Math.min(0.8, Math.sqrt(limit / blob.size) * 0.95);
  }
  throw new Error("The cropped picture is too large to save. Try cropping a smaller area.");
}

type Drag = {
  rect: CropRect;
  handle: CropHandle;
  pointer: number;
  x: number;
  y: number;
  bounds: DOMRect;
};

export function ImageCropDialog({
  src,
  crop,
  onClose,
  onApply,
}: {
  src: string;
  crop?: ImageCrop;
  onClose: () => void;
  onApply: (src: string, crop?: ImageCrop) => void;
}) {
  const media = useEditorMedia();
  const original = crop?.src ?? src;
  const [rect, setRect] = useState<CropRect>(() => crop ?? FULL_CROP);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const stage = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const drag = useRef<Drag | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function start(event: PointerEvent<HTMLElement>, handle: CropHandle) {
    if (!size || busy || event.button !== 0 || !stage.current) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      rect,
      handle,
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      bounds: stage.current.getBoundingClientRect(),
    };
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId || !size) return;
    setRect(
      adjustCrop(
        active.rect,
        active.handle,
        (event.clientX - active.x) / active.bounds.width,
        (event.clientY - active.y) / active.bounds.height,
        1 / size.width,
        1 / size.height,
      ),
    );
  }
  function finish(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer === event.pointerId) drag.current = null;
  }
  function keyboard(event: KeyboardEvent<HTMLElement>, handle: CropHandle) {
    if (!size || busy || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key))
      return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.shiftKey ? 0.05 : 0.01;
    const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
    const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
    setRect((current) => adjustCrop(current, handle, dx, dy, 1 / size.width, 1 / size.height));
  }

  async function apply() {
    const source = picture.current;
    if (!size || !source || busy) return;
    if (
      crop &&
      rect.x === crop.x &&
      rect.y === crop.y &&
      rect.width === crop.width &&
      rect.height === crop.height
    ) {
      onClose();
      return;
    }
    if (!crop && isFullCrop(rect)) {
      onClose();
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (isFullCrop(rect)) {
        onApply(original);
        return;
      }
      const file = await rasterCrop(source, rect, media?.maxBytes ?? 1024 * 1024);
      if (!mounted.current) return;
      const result = media ? await media.upload(file) : await readLocalImage(file);
      if (mounted.current) onApply(result, { src: original, ...rect });
    } catch (failure) {
      if (mounted.current)
        setError(failure instanceof Error ? failure.message : "The crop could not be saved.");
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  const pixels = size && cropPixels(rect, size.width, size.height);
  return (
    <ImageDialog title="Crop image" className={styles.cropDialog} busy={busy} onClose={onClose}>
      <div className={styles.cropInstructions}>
        Drag the edges or corners to crop. Drag inside the selection to move it.
      </div>
      <div className={styles.cropViewport}>
        <div
          ref={stage}
          className={styles.cropStage}
          onPointerMove={move}
          onPointerUp={finish}
          onPointerCancel={finish}
          onLostPointerCapture={finish}
        >
          <img
            ref={picture}
            src={original}
            crossOrigin="anonymous"
            alt="Picture to crop"
            draggable={false}
            onLoad={(event) => {
              setSize({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              });
              setError("");
            }}
            onError={() => {
              setSize(null);
              setError(
                "This picture could not be opened for cropping. If its host blocks editing, upload a copy to your pictures first.",
              );
            }}
          />
          {size && (
            <div
              className={styles.cropSelection}
              tabIndex={0}
              role="group"
              aria-label="Crop selection, use arrow keys to move"
              style={{
                left: `${rect.x * 100}%`,
                top: `${rect.y * 100}%`,
                width: `${rect.width * 100}%`,
                height: `${rect.height * 100}%`,
              }}
              onPointerDown={(event) => start(event, "move")}
              onKeyDown={(event) => keyboard(event, "move")}
            >
              <span className={styles.cropGrid} aria-hidden="true" />
              {handles.map((handle) => (
                <button
                  key={handle}
                  type="button"
                  data-edge={handle}
                  className={styles.cropHandle}
                  aria-label={`Resize crop ${handleLabels[handle].toLowerCase()}`}
                  disabled={busy}
                  onPointerDown={(event) => start(event, handle)}
                  onKeyDown={(event) => keyboard(event, handle)}
                />
              ))}
            </div>
          )}
        </div>
      </div>
      {error && (
        <p className={styles.cropError} role="alert">
          {error}
        </p>
      )}
      {/(?:\.gif(?:[?#]|$)|^data:image\/gif;)/i.test(original) && (
        <p className={styles.cropInstructions}>
          Cropping a GIF saves a still image. The original is preserved.
        </p>
      )}
      <footer className={`${shell.pageDialogActions} ${styles.cropFooter}`}>
        <span aria-live="polite">
          {pixels
            ? `${pixels.width} × ${pixels.height} px`
            : error
              ? "Picture unavailable"
              : "Loading picture…"}
        </span>
        <button type="button" disabled={busy} onClick={() => setRect(FULL_CROP)}>
          Reset crop
        </button>
        <button type="button" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className={shell.pagePrimary}
          disabled={!size || busy}
          onClick={() => void apply()}
        >
          {busy ? "Saving…" : "Apply crop"}
        </button>
      </footer>
    </ImageDialog>
  );
}
