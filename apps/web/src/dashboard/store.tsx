"use client";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from "react";
import { createDashboardState, type SampleSeed } from "./data";
import { registerDemoSegmentSizes } from "./segment-demo";
import { useSegmentsApi } from "./segment-source";
import { makeId, type DashboardState } from "./model";
import { readSelectedPublication, rememberSelectedPublication } from "./selected-publication";
import { notificationForPublication, type DashboardNotification, type NotificationOptions } from "./notifications";

interface DashboardContextValue {
  state: DashboardState;
  setState: Dispatch<SetStateAction<DashboardState>>;
  notify: (message: string, options?: NotificationOptions) => void;
  notification: DashboardNotification | null;
  heading: { path: string; title: string } | null;
  setHeading: Dispatch<SetStateAction<{ path: string; title: string } | null>>;
  dismiss: () => void;
  record: (text: string) => void;
}
const DashboardContext = createContext<DashboardContextValue | null>(null);
/** Pages that can be linked to for one publication, with `?publication=`. */
const PUBLICATION_LINKS = ["/dashboard", "/dashboard/website", "/dashboard/messages", "/dashboard/posts", "/dashboard/email", "/dashboard/settings", "/dashboard/subscribers/segments/new"];

export function DashboardProvider({
  children,
  seeds,
}: {
  children: ReactNode;
  seeds?: SampleSeed[];
}) {
  const [state, setState] = useState(() => {
    const initial = createDashboardState(seeds);
    if (typeof window === "undefined") return initial;
    const url = new URL(window.location.href);
    const requested = PUBLICATION_LINKS.includes(url.pathname)
      ? url.searchParams.get("publication")
      : null;
    const selected = [requested, readSelectedPublication()].find((id) =>
      initial.publications.some((publication) => publication.id === id),
    );
    return selected ? { ...initial, selectedId: selected } : initial;
  });
  useEffect(() => {
    if (!rememberSelectedPublication(state.selectedId)) return;
    const url = new URL(window.location.href);
    if (PUBLICATION_LINKS.includes(url.pathname) && url.searchParams.has("publication")) {
      url.searchParams.delete("publication");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
  }, [state.selectedId]);
  useLayoutEffect(() => {
    if (!useSegmentsApi && seeds) registerDemoSegmentSizes(seeds.map(({ publication, size }) => ({
      publicationId: publication.id, count: size === "full" ? 12480 : 240,
    })));
  }, [seeds]);
  const [notification, setNotification] = useState<DashboardNotification | null>(null);
  const activePublicationId = useRef(state.selectedId);
  useLayoutEffect(() => {
    activePublicationId.current = state.selectedId;
  }, [state.selectedId]);
  function notify(message: string, options?: NotificationOptions) {
    const latest = notificationForPublication({ message, ...options }, activePublicationId.current);
    if (latest) setNotification(latest);
  }
  useEffect(() => {
    if (notification?.dismissAfterMs === undefined) return;
    const timer = window.setTimeout(() => {
      setNotification((current) => current === notification ? null : current);
    }, notification.dismissAfterMs);
    return () => window.clearTimeout(timer);
  }, [notification]);
  const [heading, setHeading] = useState<DashboardContextValue["heading"]>(null);
  function record(text: string) {
    setState((s) => ({
      ...s,
      activity: [
        { id: makeId("activity"), publicationId: s.selectedId, text, time: "Just now" },
        ...s.activity,
      ],
    }));
  }
  return (
    <DashboardContext.Provider
      value={{
        state,
        setState,
        notification: notificationForPublication(notification, state.selectedId),
        heading,
        setHeading,
        notify,
        dismiss: () => setNotification(null),
        record,
      }}
    >
      {children}
    </DashboardContext.Provider>
  );
}
export function useDashboard() {
  const context = useContext(DashboardContext);
  if (!context) throw new Error("DashboardProvider is required");
  const { state } = context;
  const publication = state.publications.find((p) => p.id === state.selectedId)!;
  return {
    ...context,
    publication,
    subscribers: state.subscribers.filter((s) => s.publicationId === publication.id),
    assets: state.assets.filter((a) => a.publicationId === publication.id),
    templates: state.templates.filter(
      (t) => t.publicationId === null || t.publicationId === publication.id,
    ),
    domains: state.domains.filter((d) => d.publicationId === publication.id),
    members: state.members.filter((m) => m.publicationId === publication.id),
    activity: state.activity.filter((a) => a.publicationId === publication.id),
  };
}
