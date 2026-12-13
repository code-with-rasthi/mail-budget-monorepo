import { Suspense } from "react";
import { AuthShell, Loading } from "@/components/auth/shell";
import { SignupForm } from "@/components/auth/forms";
export const metadata = { title: "Create your account · Mail Budget" };
export default function Page() {
  return (
    <AuthShell>
      <Suspense fallback={<Loading label="Loading…" />}>
        <SignupForm />
      </Suspense>
    </AuthShell>
  );
}
