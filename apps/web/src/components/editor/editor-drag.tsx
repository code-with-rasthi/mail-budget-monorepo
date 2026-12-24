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
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { createUsePuck, type PuckAction } from "@puckeditor/core";
import { pageSectionIndex } from "@/puck/website/section-library";
import {
  canvasDropAxis,
  canvasHandlePosition,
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

function dragHit(x: number, y: number) {
  return document.elementsFromPoint(x, y).find(
    (element) => !element.closest("[data-budgetly-drag-feedback], [data-puck-overlay-portal]"),
  );
}
type Source = { id: string } | { type: string };
type Target = { zone: string; index: number; key: string; bounds?: DropRect; line?: DropRect };
type DropAction = Extract<PuckAction, { type: "insert" | "move" | "reorder" }>;
type DropDestination = {
  scope?: string;
  findDrop: (source: Source, x: number, y: number, hit: Element | undefined) => {
    target: Target;
    action: DropAction;
  } | null;
  applyDrop: (action: DropAction, announcement: string) => void;
};
type DragOptions = {
  onDrop?: () => void;
  insertPreset?: (index: number) => void;
  alternate?: { type: string; destination: DropDestination; onDrop: () => void };
  insertPageSection?: (index: number) => void;
};
const DragContext = createContext<{
  disabled: boolean;
  source: string | null;
  target: string | null;
  dragging: boolean;
  canDrag: (id: string) => boolean;
  canInsert: (type: string) => boolean;
  rootIndex: number;
  slots: (id: string) => { key: string; label: string; ids: string[] }[];
  destination: DropDestination;
  begin: (event: ReactPointerEvent, source: Source, label: string, options?: DragOptions) => void;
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
    hint?: string;
    pageSection: boolean;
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
  // Layer rows render before the drag ref's layout effect runs. Use their
  // matching document snapshot, including any block inserted this render.
  const slots = (id: string, source = api) => {
    const item = source.getSelectorForId(id) && source.getItemById(id);
    return item
      ? layerSlots(source.config, item).map(({ key, field }) => ({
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
  const plan = (source: Source, target: Target): DropAction | null => {
    const { api, disabled } = current.current;
    if (disabled) return null;
    if ("id" in source)
      return api.getPermissions({ item: api.getItemById(source.id) }).drag
        ? planLayerDrop(api.appState.data, api.config, source.id, target.zone, target.index)
        : null;
    return api.getPermissions({ type: source.type }).insert
      ? planElementDrop(api.appState.data, api.config, source.type, target.zone, target.index)
      : null;
  };
  const resolveTarget = (
    source: Source, x: number, y: number, hit: Element | undefined, pageSection = false,
  ): Target | null => {
    const { api } = current.current;
    if (!hit) return null;
    const surface = hit.closest<HTMLElement>("[data-editor-drag-scope]");
    if (scope && surface?.dataset.editorDragScope !== scope) return null;
    const sourceType = "type" in source ? source.type : api.getItemById(source.id)?.type;
    const rootOnly = scope === "layout" && (sourceType === "EmailSection" || sourceType === "EmailArticleBody");
    const slot = hit.closest<HTMLElement>("[data-layer-zone]");
    if (slot && !pageSection)
      return {
        zone: slot.dataset.layerZone!,
        index: Number(slot.dataset.layerIndex),
        key: slot.dataset.layerTarget!,
      };
    const row = hit.closest<HTMLElement>("[data-layer-id]");
    if (row && !pageSection) {
      const id = row.dataset.layerId!,
        node = layerIndex(api.appState.data, api.config).nodes.get(id);
      if (!node) return null;
      const rect = row.getBoundingClientRect(),
        fraction = (y - rect.top) / rect.height,
        children = slots(id, api);
      if (!rootOnly && !("id" in source && source.id === id) && fraction >= 0.25 && fraction <= 0.75 && children.length) {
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
    const children = id ? slots(id, api) : [];
    if (!pageSection && component && id && children.length === 1 && (!zone || !component.contains(zone))) {
      const bounds = component.getBoundingClientRect();
      if (y > bounds.top + 12 && y < bounds.bottom - 12)
        zone = canvas.querySelector<HTMLElement>(
          `[data-puck-dropzone="${CSS.escape(`${id}:${children[0].key}`)}"]`,
        );
    }
    // A banner can fill a whole section. Its parent still has to be a reachable sibling drop area.
    if (pageSection || rootOnly || !zone || !canvas.contains(zone))
      zone = canvas.querySelector<HTMLElement>(`[data-puck-dropzone="${ROOT_ZONE}"]`);
    // A section can contain Columns even if the particular column under the pointer cannot.
    if (scope === "layout" && "type" in source) {
      while (zone && canvas.contains(zone) &&
        !planElementDrop(api.appState.data, api.config, source.type, zone.dataset.puckDropzone!, 0)) {
        zone = zone.parentElement?.closest<HTMLElement>("[data-puck-dropzone]") ?? null;
      }
    }
    if (!zone || !canvas.contains(zone)) return null;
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
    const computed = getComputedStyle(zone);
    const axis = pageSection ? "vertical" : canvasDropAxis(computed.display, computed.flexDirection);
    const indexAtPointer = canvasInsertionIndex(rects as DOMRect[], x, y, axis);
    const insertion = pageSection ? pageSectionIndex(items, indexAtPointer) : indexAtPointer;
    const bounds = zone.getBoundingClientRect();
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
    return { zone: zoneId, index: insertion, key: `canvas:${zoneId}:${insertion}`, bounds: pageSection ? undefined : bounds, line };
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
  const destination: DropDestination = {
    scope,
    findDrop(source, x, y, hit) {
      const target = resolveTarget(source, x, y, hit);
      if (!target) return null;
      const action = plan(source, target);
      return action && { target, action };
    },
    applyDrop(action, message) {
      const { api } = current.current;
      api.dispatch(action);
      api.dispatch({
        type: "setUi",
        ui: { itemSelector: { zone: action.destinationZone, index: action.destinationIndex } },
        recordHistory: false,
      });
      setAnnouncement(message);
    },
  };
  const begin = (event: ReactPointerEvent, source: Source, label: string, options?: DragOptions) => {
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
    const locate = () => {
      const hit = dragHit(x, y);
      if (options?.insertPageSection) {
        const target = resolveTarget(source, x, y, hit, true);
        return {
          target,
          commit: target ? () => {
            options.insertPageSection?.(target.index);
            setAnnouncement(`Added ${label}.`);
          } : undefined,
        };
      }
      const hoveredScope = hit?.closest<HTMLElement>("[data-editor-drag-scope]")?.dataset.editorDragScope;
      const alternate = options?.alternate;
      const useAlternate = alternate && "type" in source && hoveredScope === alternate.destination.scope;
      const receiver = useAlternate ? alternate.destination : destination;
      const drop = receiver.findDrop(useAlternate ? { type: alternate.type } : source, x, y, hit);
      const hint = scope && hoveredScope && scope !== hoveredScope && !useAlternate
        ? scope === "content" ? "Drop inside Article Content" : "Drop in the email layout"
        : undefined;
      return {
        target: drop?.target ?? null,
        hint,
        commit: drop ? () => {
          (useAlternate ? alternate.onDrop : options?.onDrop)?.();
          if (options?.insertPreset && drop.action.type === "insert" && drop.action.destinationZone === ROOT_ZONE) {
            options.insertPreset(drop.action.destinationIndex);
            setAnnouncement(`Added ${label}.`);
          } else if (!options?.insertPreset) {
            receiver.applyDrop(drop.action, `${"type" in source ? "Added" : "Moved"} ${label}.`);
          }
        } : undefined,
      };
    };
    const update = () => {
      const { target, hint } = locate();
      setView({ source, label, x, y, hint, target, pageSection: !!options?.insertPageSection });
    };
    const finish = (commit = false) => {
      const { api } = current.current;
      const result = active && commit ? locate() : null;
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
      if (result?.commit) result.commit();
      else if (active) setAnnouncement("Drag cancelled. No blocks changed.");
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
        const hit = dragHit(x, y);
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
        destination,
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
          <div data-budgetly-drag-feedback data-page-section={view.pageSection || undefined} className={styles.dragFeedback}>
            <div className={styles.dragGhost} style={{ left: view.x + 14, top: view.y + 14 }}>
              {view.hint ?? view.label}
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
  insertPreset,
}: {
  type: string;
  label: string;
  onInsert: (type: string) => void;
  className: string;
  children: ReactNode;
  insertPreset?: (index: number) => void;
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
      onPointerDownCapture={(event) => drag?.begin(event, { type }, label, { insertPreset })}
      onClick={() => onInsert(type)}
    >
      {children}
    </button>
  );
}
type HandleProps = {
  componentId: string;
  componentType: string;
  drag: NonNullable<ReturnType<typeof useLayerDrag>>;
};

function CanvasDragHandle({ componentId, componentType, drag, buttonRef }: HandleProps & {
  buttonRef?: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className={styles.canvasDragHandle}
      data-puck-overlay-portal=""
      data-anchored={buttonRef ? "" : undefined}
      aria-label={`Drag ${componentType}`}
      title="Drag to reorder or move into a container"
      onPointerDownCapture={(event) => drag.begin(event, { id: componentId }, componentType)}
      onClick={(event) => event.stopPropagation()}
    >
      <svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true" fill="currentColor">
        {[3, 8, 13].map((y) => (
          <g key={y}><circle cx="4" cy={y} r="1.5" /><circle cx="10" cy={y} r="1.5" /></g>
        ))}
      </svg>
    </button>
  );
}

// The post canvas nests the article editor inside a different Puck preview. Its overlay
// can belong to the surrounding email layout. Keep the handle with the active editor.
export function PostCanvasDragHandle({ viewport, scope, ...props }: HandleProps & {
  viewport: RefObject<HTMLDivElement | null>;
  scope: "content" | "layout";
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const { componentId } = props;
  useLayoutEffect(() => {
    const frame = viewport.current;
    const button = buttonRef.current;
    if (!frame || !button) return;
    let block: HTMLElement | undefined;
    let pending = 0;
    const update = () => {
      pending = 0;
      const target = Array.from(frame.querySelectorAll<HTMLElement>(
        `[data-puck-component="${CSS.escape(componentId)}"]`,
      )).find((node) => node.closest<HTMLElement>("[data-editor-drag-scope]")?.dataset.editorDragScope === scope);
      if (block !== target) {
        if (block) resize.unobserve(block);
        block = target;
        if (block) resize.observe(block);
      }
      const point = block && canvasHandlePosition(
        block.getBoundingClientRect(), frame.getBoundingClientRect(), button.offsetWidth, button.offsetHeight,
      );
      button.style.visibility = point ? "visible" : "hidden";
      if (point) {
        button.style.left = point.left + "px";
        button.style.top = point.top + "px";
      }
    };
    const schedule = () => {
      if (!pending) pending = requestAnimationFrame(update);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(frame);
    const canvas = frame.querySelector("[data-budgetly-canvas]");
    if (canvas) resize.observe(canvas);
    // Switching Email/Web or undoing a move may replace the selected DOM element.
    const mounts = new MutationObserver(schedule);
    mounts.observe(frame, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-puck-component"] });
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    update();
    return () => {
      cancelAnimationFrame(pending);
      resize.disconnect();
      mounts.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
    };
  }, [componentId, scope, viewport]);

  return <CanvasDragHandle {...props} buttonRef={buttonRef} />;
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
        <CanvasDragHandle componentId={componentId} componentType={componentType} drag={drag} />
      )}
    </>
  );
}
