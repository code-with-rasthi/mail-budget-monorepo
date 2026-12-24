import type { ApiPublication } from "@/lib/publication";
import { toPublication, useAccount } from "./account";
import { useDashboard } from "./store";

/** Merges a publication the API returned into the dashboard state. */
export function useApplyPublication() {
  const { setState } = useDashboard();
  const { me } = useAccount();
  return (updated: ApiPublication) =>
    setState((st) => ({
      ...st,
      publications: st.publications.map((p) =>
        p.id === updated.id ? toPublication(updated, me, p) : p,
      ),
    }));
}
