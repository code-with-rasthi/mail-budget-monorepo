"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api, ApiError, type Me } from "@/lib/api";
import { defaultPublication, type SampleSeed } from "./data";
import { initials, type Member } from "./model";

interface AccountContextValue {
  me: Me;
  logout: () => Promise<void>;
}
const AccountContext = createContext<AccountContextValue | null>(null);

type Status =
  { state: "loading" } | { state: "ready"; me: Me } | { state: "error"; message: string };

/**
 * Gate for the dashboard: only signed-in people who finished onboarding get
 * in. Everyone else is sent to log in or to finish setup, and comes back to
 * the page they asked for afterwards.
 */
export function AccountProvider({
  children,
  fallback,
}: {
  children: ReactNode;
  fallback: (status: "loading" | { error: string; retry: () => void }) => ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const [status, setStatus] = useState<Status>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const here = pathname + (query ? "?" + query : "");

  useEffect(() => {
    let active = true;
    api<Me>("/auth/me")
      .then((me) => {
        if (!active) return;
        if (!me.publications.some((p) => p.onboardingCompletedAt))
          return router.replace("/onboarding?next=" + encodeURIComponent(here));
        setStatus({ state: "ready", me });
      })
      .catch((err: ApiError) => {
        if (!active) return;
        if (err.status === 401) router.replace("/login?next=" + encodeURIComponent(here));
        else setStatus({ state: "error", message: err.message });
      });
    return () => {
      active = false;
    };
    // Checked once per visit (and on retry), not on every in-dashboard navigation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router, attempt]);

  if (status.state === "loading") return fallback("loading");
  if (status.state === "error")
    return fallback({
      error: status.message,
      retry: () => {
        setStatus({ state: "loading" });
        setAttempt((n) => n + 1);
      },
    });
  async function logout() {
    try {
      await api("/auth/logout", { method: "POST" });
    } finally {
      router.replace("/login");
    }
  }
  return (
    <AccountContext.Provider value={{ me: status.me, logout }}>{children}</AccountContext.Provider>
  );
}

export function useAccount() {
  const context = useContext(AccountContext);
  if (!context) throw new Error("AccountProvider is required");
  return context;
}

const ROLES: Record<string, Member["role"]> = { OWNER: "Owner", WRITER: "Writer" };

/** The account's finished publications, as seeds for the sample workspace. */
export function seedsFor(me: Me): SampleSeed[] {
  return me.publications
    .filter((p) => p.onboardingCompletedAt)
    .map((p, i) => ({
      publication: {
        ...defaultPublication,
        id: p.id,
        name: p.name,
        slug: p.slug,
        logo: initials(p.name),
        logoUrl: p.logoUrl ?? undefined,
        description: "",
        sender: p.name,
        replyTo: me.email,
      },
      size: i === 0 ? "full" : "small",
      owner: {
        name: me.name ?? me.email,
        email: me.email,
        role: ROLES[p.role.toUpperCase()] ?? "Editor",
      },
    }));
}

export function accountInitials(me: Me) {
  return initials(me.name ?? "") || me.email.slice(0, 2).toUpperCase();
}
