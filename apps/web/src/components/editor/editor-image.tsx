"use client";

/* eslint-disable @next/next/no-img-element */
import { useLayoutEffect, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { createUsePuck, registerOverlayPortal, useGetPuck } from "@puckeditor/core";
import { contentImageUrl, contentUrl } from "@/content/render";
import { emailUrl } from "@/puck/newsletter/render";
import { readImageCrop, replaceImageSource, type ImageCrop } from "@/puck/shared/image-crop";
import { EditorIcon, type IconName } from "./editor-icon";
import { runBlockAction, ToolbarMenu, useFloatingPosition } from "./floating-toolbar";
import { ImageReplacementDialog } from "./website-image-input";
import { ImageCropDialog } from "./image-crop-dialog";
import { ImageDialog } from "./image-dialog";
import toolbar from "./formatting-toolbar.module.css";
import styles from "./image-tools.module.css";

type ImageProps = {
  id: string;
  editing: boolean;
  src: string | null;
  alt: string;
  className?: string;
  style?: CSSProperties;
  fallback?: ReactNode;
};

export function EditorImage({ editing, ...props }: ImageProps) {
  return editing ? (
    <EditableImage {...props} />
  ) : props.src ? (
    <img src={props.src} alt={props.alt} className={props.className} style={props.style} />
  ) : (
    (props.fallback ?? null)
  );
}

const useImagePuck = createUsePuck();

function EditableImage({ id, src, alt, className, style, fallback }: Omit<ImageProps, "editing">) {
  const selected = useImagePuck((state) => state.selectedItem?.props.id === id);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      {src ? (
        <img
          ref={setAnchor}
          src={src}
          alt={alt}
          className={className}
          style={style}
          draggable={false}
        />
      ) : (
        <div ref={setAnchor}>{fallback ?? <p>Choose an image URL</p>}</div>
      )}
      {selected && anchor && <ImageToolbar id={id} anchor={anchor} />}
    </>
  );
}

function ImageToolbar({ id, anchor }: { id: string; anchor: HTMLElement }) {
  const getPuck = useGetPuck();
  const item = useImagePuck((state) => state.selectedItem);
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  const [modal, setModal] = useState<"replace" | "crop" | "link" | null>(null);
  useFloatingPosition(anchor, bar);
  useLayoutEffect(() => {
    if (bar) return registerOverlayPortal(bar, { disableDrag: true });
  }, [bar]);
  if (!item || item.props.id !== id) return null;
  const permissions = getPuck().getPermissions({ item });
  const editable = permissions.edit;
  const src = typeof item.props.src === "string" ? item.props.src : "";
  const href = typeof item.props.href === "string" ? item.props.href : "";
  const crop = readImageCrop(item.props.crop);
  const cropSource = contentImageUrl(crop?.src ?? src, { web: true, allowLocal: true });
  const close = () => setModal(null);

  function replace(patch: Record<string, unknown>, expectedSrc?: string) {
    const api = getPuck();
    const current = api.getItemById(id);
    const selector = api.getSelectorForId(id);
    if (!current || !selector || !api.getPermissions({ item: current }).edit) return false;
    if (expectedSrc !== undefined && current.props.src !== expectedSrc) return false;
    api.dispatch({
      type: "replace",
      destinationZone: selector.zone,
      destinationIndex: selector.index,
      data: { ...current, props: { ...current.props, ...patch } },
    });
    return true;
  }

  function button(
    label: string,
    icon: IconName,
    action: () => void,
    disabled: boolean,
    showLabel = false,
    pressed?: boolean,
  ) {
    return (
      <button
        type="button"
        className={showLabel ? styles.imageAction : toolbar.tool}
        aria-label={label}
        title={label}
        disabled={disabled}
        aria-pressed={pressed}
        onClick={action}
      >
        <EditorIcon name={icon} size={16} />
        {showLabel && label}
      </button>
    );
  }

  function applyCrop(next: string, metadata?: ImageCrop) {
    if (!replace({ src: next, crop: metadata }, src))
      throw new Error("The selected image changed. Reopen cropping and try again.");
    close();
  }

  return createPortal(
    <div
      ref={setBar}
      className={`${toolbar.bar} ${styles.imageBar}`}
      role="toolbar"
      aria-label="Image editing"
      data-budgetly-image-toolbar=""
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      {button("Replace", "replace-image", () => setModal("replace"), !editable, true)}
      {button("Crop", "crop", () => setModal("crop"), !editable || !cropSource, true)}
      <span className={toolbar.divider} />
      {button("Link", "link", () => setModal("link"), !editable, false, !!href)}
      <span className={toolbar.divider} />
      {button(
        "Duplicate",
        "duplicate",
        () => runBlockAction(getPuck(), id, "duplicate"),
        !permissions.duplicate,
      )}
      {button(
        "Delete",
        "delete",
        () => runBlockAction(getPuck(), id, "delete"),
        !permissions.delete,
      )}
      <span className={toolbar.divider} />
      <ToolbarMenu label="More image options" icon={<span className={toolbar.ellipsis}>···</span>}>
        {(dismiss) => (
          <>
            {crop && cropSource && (
              <button
                type="button"
                disabled={!editable}
                onClick={() => {
                  dismiss();
                  replace(replaceImageSource(crop.src));
                }}
              >
                Restore original picture
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                dismiss();
                runBlockAction(getPuck(), id, "parent");
              }}
            >
              Select parent
            </button>
          </>
        )}
      </ToolbarMenu>
      {editable && modal === "replace" && (
        <ImageReplacementDialog
          src={src}
          allowRemove
          onClose={close}
          onPick={(next) => {
            replace(replaceImageSource(next));
            close();
          }}
        />
      )}
      {editable && modal === "crop" && cropSource && (
        <ImageCropDialog src={src} crop={crop} onClose={close} onApply={applyCrop} />
      )}
      {editable && modal === "link" && (
        <ImageLinkDialog
          href={href}
          email={item.type === "EmailImage"}
          onClose={close}
          onApply={(next) => {
            replace({ href: next });
            close();
          }}
        />
      )}
    </div>,
    document.body,
  );
}

function ImageLinkDialog({
  href,
  email,
  onClose,
  onApply,
}: {
  href: string;
  email: boolean;
  onClose: () => void;
  onApply: (href: string) => void;
}) {
  const [value, setValue] = useState(href);
  const [error, setError] = useState(false);
  return (
    <ImageDialog title="Image link" onClose={onClose}>
      <form
        className={styles.linkForm}
        onSubmit={(event) => {
          event.preventDefault();
          const next = value.trim();
          const valid = email ? emailUrl(next) : contentUrl(next, { web: true });
          if (next && !valid) {
            setError(true);
            return;
          }
          onApply(valid ?? "");
        }}
      >
        <label>
          Destination URL
          <input
            value={value}
            maxLength={2048}
            placeholder="https://"
            aria-invalid={error}
            onChange={(event) => {
              setValue(event.target.value);
              setError(false);
            }}
          />
        </label>
        {error && (
          <p role="alert" className={styles.cropError}>
            Enter a valid link URL.
          </p>
        )}
        <div className={styles.linkFooter}>
          {href && (
            <button type="button" onClick={() => onApply("")}>
              Remove link
            </button>
          )}
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className={styles.primary} type="submit">
            Save
          </button>
        </div>
      </form>
    </ImageDialog>
  );
}
