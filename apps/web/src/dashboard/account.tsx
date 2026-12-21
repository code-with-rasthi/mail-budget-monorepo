"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api, ApiError, type Me } from "@/lib/api";
import type { ApiPublication } from "@/lib/publication";
import { defaultPublication, type SampleSeed } from "./data";
import { initials, type Member, type Publication } from "./model";

interface AccountContextValue {
  me: Me;
  /** The account's finished publications, with full details. */
  publications: ApiPublication[];
  logout: () => Promise<void>;
}
const AccountContext = createContext<AccountContextValue | null>(null);

type Status =
  | { state: "loading" }
  | { state: "ready"; me: Me; publications: ApiPublication[] }
  | { state: "error"; message: string };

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
    Promise.all([api<Me>("/auth/me"), api<{ items: ApiPublication[] }>("/publications")])
      .then(([me, { items }]) => {
        if (!active) return;
        const publications = items.filter((p) => p.onboardingCompletedAt);
        if (!publications.length)
          return router.replace("/onboarding?next=" + encodeURIComponent(here));
        setStatus({ state: "ready", me, publications });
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
    <AccountContext.Provider value={{ me: status.me, publications: status.publications, logout }}>
      {children}
    </AccountContext.Provider>
  );
}

export function useAccount() {
  const context = useContext(AccountContext);
  if (!context) throw new Error("AccountProvider is required");
  return context;
}

const ROLES: Record<string, Member["role"]> = { OWNER: "Owner", WRITER: "Writer" };
const ROLE_LABELS: Record<string, NonNullable<Publication["role"]>> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  EDITOR: "Editor",
  WRITER: "Writer",
};

/** The sample team only knows Owner, Editor and Writer. */
export function memberRole(apiRole: string): Member["role"] {
  return ROLES[apiRole.toUpperCase()] ?? "Editor";
}

/**
 * A publication from the API in the dashboard's shape. Sender and reply-to
 * stay local until email sending is connected.
 */
export function toPublication(
  p: ApiPublication,
  me: Pick<Me, "email">,
  current?: Publication,
): Publication {
  return {
    ...defaultPublication,
    ...current,
    id: p.id,
    name: p.name,
    slug: p.slug,
    description: p.description ?? "",
    color: p.brandColor,
    logo: initials(p.name),
    logoUrl: p.logoUrl ?? undefined,
    mailingAddress: p.mailingAddress ?? null,
    mailingAddressFields: p.mailingAddressFields ?? null,
    category: p.category,
    timezone: p.timezone,
    permissions: p.permissions,
    role: ROLE_LABELS[p.role.toUpperCase()] ?? "Editor",
    sender: current?.sender ?? p.name,
    replyTo: current?.replyTo ?? me.email,
  };
}

/** The account's finished publications, as seeds for the sample workspace. */
export function seedsFor(me: Me, publications: ApiPublication[]): SampleSeed[] {
  return publications.map((p, i) => ({
    publication: toPublication(p, me),
    size: i === 0 ? "full" : "small",
    owner: { name: me.name ?? me.email, email: me.email, role: memberRole(p.role) },
  }));
}

/** Whether the signed-in person may change a publication's details. */
export function canEditPublication(p: Publication) {
  return p.permissions ? p.permissions.includes("publication.update") : true;
}

export function accountInitials(me: Me) {
  return initials(me.name ?? "") || me.email.slice(0, 2).toUpperCase();
}
