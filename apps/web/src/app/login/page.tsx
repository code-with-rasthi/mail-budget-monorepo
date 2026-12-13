import { Suspense } from "react";
import { AuthShell, Loading } from "@/components/auth/shell";
import { LoginForm } from "@/components/auth/forms";
export const metadata = { title: "Log in · Mail Budget" };
export default function Page() {
  return (
    <AuthShell>
      <Suspense fallback={<Loading label="Loading…" />}>
        <LoginForm />
      </Suspense>
    </AuthShell>
  );
}
