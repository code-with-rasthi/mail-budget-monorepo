import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from "react";
import { createPortal } from "react-dom";
import type { Overrides } from "@puckeditor/core";
import { CanvasDragOverlay } from "./editor-drag";
import { EditorIcon } from "./editor-icon";
import { LayoutToolbarTheme } from "./layout-toolbar";
import type { SectionLocation, SectionTarget } from "@/puck/website/section-library";
import styles from "./section-library.module.css";

export const SectionInsertionContext = createContext<{
  items: SectionLocation[];
  canvas: RefObject<HTMLDivElement | null>;
  viewport: RefObject<HTMLDivElement | null>;
  open: (target: SectionTarget, initial?: string) => void;
  selected: string | null;
  hovered: string | null;
  setHovered: Dispatch<SetStateAction<string | null>>;
  locked: string | null;
  setLocked: Dispatch<SetStateAction<string | null>>;
  dragging: boolean;
} | null>(null);

function SectionOverlay({
  children,
  hover,
  componentId,
  isSelected,
  componentType,
}: {
  children: ReactNode;
  hover: boolean;
  isSelected: boolean;
  componentId: string;
  componentType: string;
}) {
  const context = useContext(SectionInsertionContext);
  const entry = context?.items.find((item) => item.id === componentId);
  const setHovered = context?.setHovered;
  useEffect(() => {
    if (!entry || !hover || !setHovered) return;
    setHovered(componentId);
    return () => setHovered((previous) => (previous === componentId ? null : previous));
  }, [entry, hover, componentId, setHovered]);
  return (
    <CanvasDragOverlay
      componentId={componentId}
      componentType={componentType}
      isSelected={isSelected}
    >
      <LayoutToolbarTheme componentType={componentType}>{children}</LayoutToolbarTheme>
    </CanvasDragOverlay>
  );
}

// Puck only mounts an overlay while its own bounds are visible. Keep the selected
// section's action beside the canvas so nested selections do not lose the action.
export function SectionInsertionControl() {
  const context = useContext(SectionInsertionContext);
  if (!context || context.dragging) return null;
  const id = context.locked ?? context.selected ?? context.hovered;
  const entry = context.items.find((item) => item.id === id);
  return entry ? <InsertionButton entry={entry} context={context} /> : null;
}

function InsertionButton({
  entry,
  context,
}: {
  entry: SectionLocation;
  context: NonNullable<React.ContextType<typeof SectionInsertionContext>>;
}) {
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const canvas = context.canvas.current;
    const viewport = context.viewport.current;
    const element = canvas?.querySelector<HTMLElement>(
      `[data-budgetly-block-id="${CSS.escape(entry.id)}"]`,
    );
    if (!canvas || !viewport || !element) return;
    const next = entry.nextId
      ? canvas.querySelector<HTMLElement>(`[data-budgetly-block-id="${CSS.escape(entry.nextId)}"]`)
      : null;
    const update = () => {
      const rect = element.getBoundingClientRect();
      const bounds = viewport.getBoundingClientRect();
      const inset = 12;
      const nextTop = next?.getBoundingClientRect().top;
      // Cloudline's overlapping white panel covers part of the hero's physical bounds.
      const bottom =
        nextTop !== undefined && nextTop > rect.top + 24 && nextTop < rect.bottom
          ? nextTop
          : rect.bottom;
      setPoint(
        bounds.width >= inset * 2 && bottom > bounds.top + inset && bottom < bounds.bottom - inset
          ? {
              x: Math.max(
                bounds.left + inset,
                Math.min(bounds.right - inset, rect.left + rect.width / 2),
              ),
              y: bottom,
            }
          : null,
      );
    };
    const frame = requestAnimationFrame(update);
    const observer = new ResizeObserver(update);
    observer.observe(element);
    observer.observe(viewport);
    observer.observe(canvas);
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [entry, context.canvas, context.viewport]);
  if (!point) return null;
  return createPortal(
    <button
      ref={button}
      type="button"
      data-puck-overlay-portal=""
      className={styles.insertButton}
      style={{ left: point.x, top: point.y }}
      aria-label={`Add section below ${entry.name}`}
      title="Add section below"
      onPointerEnter={() => context.setLocked(entry.id)}
      onPointerLeave={() => {
        if (document.activeElement !== button.current) context.setLocked(null);
      }}
      onFocus={() => context.setLocked(entry.id)}
      onBlur={() => context.setLocked(null)}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        context.open({ afterId: entry.id });
      }}
    >
      <EditorIcon name="plus" size={14} />
    </button>,
    document.body,
  );
}

export const sectionEditorOverrides: Partial<Overrides> = { componentOverlay: SectionOverlay };
