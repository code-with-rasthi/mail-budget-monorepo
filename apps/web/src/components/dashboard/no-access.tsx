import type { Publication } from "@/dashboard/model";
import { Empty, Panel } from "./ui";

/** Shown in place of a page that is switched off for everyone. */
export function NotAvailable() {
  return (
    <Panel>
      <Empty title="This page isn’t available yet" description="We’re still working on it. Please come back later." />
    </Panel>
  );
}

/** Shown in place of a page or settings section the person's role can't open. */
export function NoAccess({ publication }: { publication: Publication }) {
  return (
    <Panel>
      <Empty
        title="You don’t have access to this page"
        description={`Your role in ${publication.name} is ${publication.role ?? "Contributor"}. Ask the Owner or an Admin if you need it.`}
      />
    </Panel>
  );
}
