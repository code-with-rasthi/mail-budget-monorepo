"use client";
import type { ReactNode } from "react";
import { AccountProvider, seedsFor, useAccount } from "@/dashboard/account";
import { DashboardProvider } from "@/dashboard/store";
import { DashboardShell } from "./shell";
import s from "./dashboard.module.css";

/** Signed-in account first, then the workspace built from its publications. */
export function DashboardWorkspace({ children }: { children: ReactNode }) {
  return (
    <AccountProvider
      fallback={(status) =>
        status === "loading" ? (
          <div className={s.pageStatus} role="status">
            <span className={s.pageSpinner} aria-hidden="true" />
            Loading your publication workspace…
          </div>
        ) : (
          <div className={s.pageStatus} role="alert">
            <p>{status.error}</p>
            <button type="button" className={s.button + " " + s.secondary} onClick={status.retry}>
              Try again
            </button>
          </div>
        )
      }
    >
      <Workspace>{children}</Workspace>
    </AccountProvider>
  );
}

function Workspace({ children }: { children: ReactNode }) {
  const { me, publications } = useAccount();
  return (
    <DashboardProvider key={me.id} seeds={seedsFor(me, publications)}>
      <DashboardShell>{children}</DashboardShell>
    </DashboardProvider>
  );
}
