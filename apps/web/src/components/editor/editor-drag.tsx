"use client";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { createUsePuck, type Overrides, type PuckAction } from "@puckeditor/core";
import {
  canvasInsertionIndex,
  layerIndex,
  layerSlots,
  planElementDrop,
  planLayerDrop,
  ROOT_ZONE,
  type DropRect,
} from "./layer-drop";
import styles from "./editor-shell.module.css";

const useDragPuck = createUsePuck();
type Source = { id: string } | { type: string };
type Target = { zone: string; index: number; key: string; bounds?: DropRect; line?: DropRect };
const DragContext = createContext<{
  disabled: boolean;
  source: string | null;
  target: string | null;
  dragging: boolean;
  canDrag: (id: string) => boolean;
  canInsert: (type: string) => boolean;
  rootIndex: number;
  slots: (id: string) => { key: string; label: string; ids: string[] }[];
  begin: (event: ReactPointerEvent, source: Source, label: string) => void;
} | null>(null);

export function EditorDragProvider({
  children,
  disabled = false,
  scope,
}: {
  children: ReactNode;
  disabled?: boolean;
  scope?: string;
}) {
  const api = useDragPuck((state) => state);
  const current = useRef({ api, disabled });
  useLayoutEffect(() => {
    current.current = { api, disabled };
  }, [api, disabled]);
  const [view, setView] = useState<{
    source: Source;
    label: string;
    x: number;
    y: number;
    target: Target | null;
  } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const cleanup = useRef<(() => void) | null>(null);
  const suppressClick = useRef(false);
  const suppressOrigin = useRef<HTMLElement | null>(null);
  const clickTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const canDrag = (id: string) => {
    const item = api.getItemById(id);
    return !disabled && !!item && api.getPermissions({ item }).drag;
  };
  const slots = (id: string) => {
    const item = api.getItemById(id);
    return item
      ? layerSlots(api.config, item).map(({ key, field }) => ({
          key,
          label:
            field.label ??
            (key === "content"
              ? "Inside container"
              : key === "left"
                ? "Left column"
                : key === "right"
                  ? "Right column"
                  : key),
          ids: (Array.isArray(item.props[key]) ? item.props[key] : []).map(
            (child) => child.props.id as string,
          ),
        }))
      : [];
  };
  const plan = (source: Source, target: Target | null): PuckAction | null => {
    const { api, disabled } = current.current;
    if (disabled || !target) return null;
    if ("id" in source)
      return canDrag(source.id)
        ? planLayerDrop(api.appState.data, api.config, source.id, target.zone, target.index)
        : null;
    return api.getPermissions({ type: source.type }).insert
      ? planElementDrop(api.appState.data, api.config, source.type, target.zone, target.index)
      : null;
  };
  const resolveTarget = (x: number, y: number): Target | null => {
    const { api } = current.current;
    const hit = document
      .elementsFromPoint(x, y)
      .find(
        (element) => !element.closest("[data-budgetly-drag-feedback], [data-puck-overlay-portal]"),
      );
    if (!hit) return null;
    const surface = hit.closest<HTMLElement>("[data-editor-drag-scope]");
    if (scope && surface?.dataset.editorDragScope !== scope) return null;
    const slot = hit.closest<HTMLElement>("[data-layer-zone]");
    if (slot)
      return {
        zone: slot.dataset.layerZone!,
        index: Number(slot.dataset.layerIndex),
        key: slot.dataset.layerTarget!,
      };
    const row = hit.closest<HTMLElement>("[data-layer-id]");
    if (row) {
      const id = row.dataset.layerId!,
        node = layerIndex(api.appState.data, api.config).nodes.get(id);
      if (!node) return null;
      const rect = row.getBoundingClientRect(),
        fraction = (y - rect.top) / rect.height,
        children = slots(id);
      if (fraction >= 0.25 && fraction <= 0.75 && children.length) {
        if (!api.appState.ui.itemExpanded?.[id])
          api.dispatch({
            type: "setUi",
            ui: { itemExpanded: { ...api.appState.ui.itemExpanded, [id]: true } },
            recordHistory: false,
          });
        return children.length === 1
          ? { zone: `${id}:${children[0].key}`, index: children[0].ids.length, key: `${id}:inside` }
          : null;
      }
      const after = fraction >= 0.5;
      return {
        zone: node.zone,
        index: node.index + (after ? 1 : 0),
        key: `${id}:${after ? "after" : "before"}`,
      };
    }
    const canvas = scope ? surface : hit.closest<HTMLElement>("[data-budgetly-canvas]");
    if (!canvas) return null;
    let zone = hit.closest<HTMLElement>("[data-puck-dropzone]");
    // Treat a container's padding and unused height as useful drop areas too.
    const component = hit.closest<HTMLElement>("[data-puck-component]");
    const id = component && canvas.contains(component) ? component.dataset.puckComponent : undefined;
    const children = id ? slots(id) : [];
    if (component && id && children.length === 1 && (!zone || !component.contains(zone))) {
      const bounds = component.getBoundingClientRect();
      if (y > bounds.top + 12 && y < bounds.bottom - 12)
        zone = canvas.querySelector<HTMLElement>(
          `[data-puck-dropzone="${CSS.escape(`${id}:${children[0].key}`)}"]`,
        );
    }
    if (!zone || !canvas.contains(zone)) zone = canvas.querySelector<HTMLElement>(`[data-puck-dropzone="${ROOT_ZONE}"]`);
    if (!zone) return null;
    const zoneId = zone.dataset.puckDropzone!,
      index = layerIndex(api.appState.data, api.config),
      items = index.zones.get(zoneId);
    if (!items) return null;
    const rects = items.map((item) =>
      canvas
        .querySelector<HTMLElement>(`[data-puck-component="${CSS.escape(item.props.id)}"]`)
        ?.getBoundingClientRect(),
    );
    if (rects.some((rect) => !rect)) return null;
    const computed = getComputedStyle(zone),
      axis =
        computed.display === "grid"
          ? "grid"
          : computed.flexDirection.startsWith("row")
            ? "horizontal"
            : "vertical";
    const insertion = canvasInsertionIndex(rects as DOMRect[], x, y, axis),
      bounds = zone.getBoundingClientRect();
    const neighbor = rects[insertion] ?? rects[insertion - 1];
    let line: DropRect;
    if (axis === "horizontal") {
      const left = neighbor
        ? insertion < rects.length
          ? neighbor.left
          : neighbor.right
        : bounds.left + 4;
      line = { left, right: left + 3, top: bounds.top, bottom: bounds.bottom };
    } else {
      const top = neighbor
        ? insertion < rects.length
          ? neighbor.top
          : neighbor.bottom
        : bounds.top + 4;
      line = {
        left: axis === "grid" && neighbor ? neighbor.left : bounds.left,
        right: axis === "grid" && neighbor ? neighbor.right : bounds.right,
        top,
        bottom: top + 3,
      };
    }
    return { zone: zoneId, index: insertion, key: `canvas:${zoneId}:${insertion}`, bounds, line };
  };
  useEffect(
    () => () => {
      cleanup.current?.();
      clearTimeout(clickTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (disabled) cleanup.current?.();
  }, [disabled]);
  const begin = (event: ReactPointerEvent, source: Source, label: string) => {
    if (
      event.button !== 0 ||
      ("id" in source
        ? !canDrag(source.id)
        : disabled || !api.getPermissions({ type: source.type }).insert)
    )
      return;
    event.stopPropagation();
    event.preventDefault();
    cleanup.current?.();
    const start = { x: event.clientX, y: event.clientY },
      pointerId = event.pointerId;
    let active = false,
      x = start.x,
      y = start.y,
      frame = 0;
    const origin = event.currentTarget as HTMLElement;
    origin.setPointerCapture(pointerId);
    const oldCursor = document.body.style.cursor,
      oldSelect = document.body.style.userSelect;
    const update = () => {
      const target = resolveTarget(x, y);
      setView({ source, label, x, y, target: plan(source, target) ? target : null });
    };
    const finish = (commit = false) => {
      const { api } = current.current;
      const target = active && commit ? resolveTarget(x, y) : null,
        action = active && commit ? plan(source, target) : null;
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", cancel);
      cancelAnimationFrame(frame);
      if (origin.hasPointerCapture(pointerId)) origin.releasePointerCapture(pointerId);
      document.body.style.cursor = oldCursor;
      document.body.style.userSelect = oldSelect;
      document.body.removeAttribute("data-budgetly-dragging");
      setView(null);
      cleanup.current = null;
      if (active) api.dispatch({ type: "setUi", ui: { isDragging: false }, recordHistory: false });
      if (action && "destinationZone" in action && "destinationIndex" in action) {
        api.dispatch(action);
        api.dispatch({
          type: "setUi",
          ui: { itemSelector: { zone: action.destinationZone, index: action.destinationIndex } },
          recordHistory: false,
        });
        setAnnouncement(`${"type" in source ? "Added" : "Moved"} ${label}.`);
      } else if (active) setAnnouncement("Drag cancelled. No blocks changed.");
      suppressClick.current = active;
      suppressOrigin.current = origin;
      clearTimeout(clickTimer.current);
      clickTimer.current = setTimeout(() => {
        suppressClick.current = false;
      }, 150);
    };
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      x = next.clientX;
      y = next.clientY;
      if (!active && Math.hypot(x - start.x, y - start.y) < 5) return;
      next.preventDefault();
      next.stopPropagation();
      if (!active) {
        active = true;
        suppressClick.current = true;
        document.body.style.cursor = "grabbing";
        document.body.style.userSelect = "none";
        document.body.setAttribute("data-budgetly-dragging", "true");
        current.current.api.dispatch({
          type: "setUi",
          ui: { isDragging: true },
          recordHistory: false,
        });
      }
      update();
    };
    const up = (next: PointerEvent) => {
      if (next.pointerId === pointerId) {
        x = next.clientX;
        y = next.clientY;
        finish(true);
      }
    };
    const cancel = () => finish();
    const key = (next: KeyboardEvent) => {
      if (next.key === "Escape") {
        next.preventDefault();
        next.stopPropagation();
        finish();
      }
    };
    const scroll = () => {
      if (active) {
        const hit = document
          .elementsFromPoint(x, y)
          .find(
            (element) =>
              !element.closest("[data-budgetly-drag-feedback], [data-puck-overlay-portal]"),
          );
        const scroller = hit?.closest<HTMLElement>(
          "[data-budgetly-canvas-scroll], #editor-side-panel",
        );
        if (scroller) {
          const bounds = scroller.getBoundingClientRect(),
            delta = y < bounds.top + 30 ? -9 : y > bounds.bottom - 30 ? 9 : 0;
          if (delta) {
            scroller.scrollTop += delta;
            update();
          }
        }
      }
      frame = requestAnimationFrame(scroll);
    };
    window.addEventListener("pointermove", move, { capture: true, passive: false });
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", cancel, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", cancel);
    cleanup.current = cancel;
    frame = requestAnimationFrame(scroll);
  };
  return (
    <DragContext.Provider
      value={{
        disabled,
        source: view && "id" in view.source ? view.source.id : null,
        dragging: !!view,
        target: view?.target?.key ?? null,
        canDrag,
        canInsert: (type) => !disabled && api.getPermissions({ type }).insert,
        rootIndex: api.appState.data.content.length,
        slots,
        begin,
      }}
    >
      <div
        style={{ display: "contents" }}
        onClickCapture={(event) => {
          const consumed =
            suppressClick.current &&
            event.target instanceof Node &&
            suppressOrigin.current?.contains(event.target);
          suppressClick.current = false;
          if (consumed) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        {children}
      </div>
      <span role="status" className={styles.dragAnnouncement}>
        {announcement}
      </span>
      {view &&
        createPortal(
          <div data-budgetly-drag-feedback className={styles.dragFeedback}>
            <div className={styles.dragGhost} style={{ left: view.x + 14, top: view.y + 14 }}>
              {view.label}
            </div>
            {view.target?.bounds && (
              <div className={styles.canvasDropTarget} style={rectStyle(view.target.bounds)} />
            )}
            {view.target?.line && (
              <div className={styles.canvasDropLine} style={rectStyle(view.target.line)} />
            )}
          </div>,
          document.body,
        )}
    </DragContext.Provider>
  );
}
function rectStyle(rect: DropRect) {
  return {
    left: rect.left,
    top: rect.top,
    width: Math.max(3, rect.right - rect.left),
    height: Math.max(3, rect.bottom - rect.top),
  };
}
export function useLayerDrag() {
  return useContext(DragContext);
}
export function EditorDragScope({
  value, children,
}: { value: ReturnType<typeof useLayerDrag>; children: ReactNode }) {
  return <DragContext.Provider value={value}>{children}</DragContext.Provider>;
}
export function LayerEndTarget() {
  const drag = useLayerDrag();
  if (!drag?.dragging) return null;
  return (
    <div
      data-layer-zone={ROOT_ZONE}
      data-layer-index={drag.rootIndex}
      data-layer-target="root:end"
      className={`${styles.layerDropSlot} ${drag.target === "root:end" ? styles.layerDropInside : ""}`}
    >
      Move to page level
    </div>
  );
}
export function DraggableElement({
  type,
  label,
  onInsert,
  className,
  children,
}: {
  type: string;
  label: string;
  onInsert: (type: string) => void;
  className: string;
  children: ReactNode;
}) {
  const api = useDragPuck((state) => state),
    drag = useLayerDrag(),
    disabled = !(drag?.canInsert(type) ?? api.getPermissions({ type }).insert);
  return (
    <button
      type="button"
      disabled={disabled}
      className={className}
      aria-label={`Add ${label}`}
      title={`Drag to the canvas or click to add ${label}`}
      onPointerDownCapture={(event) => drag?.begin(event, { type }, label)}
      onClick={() => onInsert(type)}
    >
      {children}
    </button>
  );
}
export function CanvasDragOverlay({
  children,
  isSelected,
  componentId,
  componentType,
}: {
  children: ReactNode;
  isSelected: boolean;
  componentId: string;
  componentType: string;
}) {
  const drag = useLayerDrag();
  return (
    <>
      {children}
      {isSelected && drag?.canDrag(componentId) && (
        <button
          type="button"
          className={styles.canvasDragHandle}
          aria-label={`Drag ${componentType}`}
          title="Drag to reorder or move into a container"
          onPointerDownCapture={(event) => drag.begin(event, { id: componentId }, componentType)}
          onClick={(event) => event.stopPropagation()}
        >
          <svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true" fill="currentColor">
            <circle cx="4" cy="3" r="1.5" />
            <circle cx="10" cy="3" r="1.5" />
            <circle cx="4" cy="8" r="1.5" />
            <circle cx="10" cy="8" r="1.5" />
            <circle cx="4" cy="13" r="1.5" />
            <circle cx="10" cy="13" r="1.5" />
          </svg>
        </button>
      )}
    </>
  );
}
export const editorDragOverrides: Partial<Overrides> = { componentOverlay: CanvasDragOverlay };
