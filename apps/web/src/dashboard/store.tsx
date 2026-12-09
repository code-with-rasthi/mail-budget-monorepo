"use client";
import {
  createContext,
  useContext,
  useState,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from "react";
import { createDashboardState, sampleAnalytics } from "./data";
import { makeId, type DashboardState } from "./model";
interface DashboardContextValue {
  state: DashboardState;
  setState: Dispatch<SetStateAction<DashboardState>>;
  notify: (message: string) => void;
  message: string;
  dismiss: () => void;
  record: (text: string) => void;
}
const DashboardContext = createContext<DashboardContextValue | null>(null);
export function DashboardProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(createDashboardState);
  const [message, setMessage] = useState("");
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
        message,
        notify: setMessage,
        dismiss: () => setMessage(""),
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
    analytics: sampleAnalytics[publication.id] ?? {
      visitors: 0,
      clickRate: 0,
      subscriberChange: "0%",
      visitorChange: "0%",
      growth: Array(12).fill(0) as number[],
    },
    posts: state.posts.filter((p) => p.publicationId === publication.id),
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
