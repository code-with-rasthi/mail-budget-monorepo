"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { EditorLoading } from "@/components/editor/editor-loading";
import shell from "@/components/editor/editor-shell.module.css";
import { openSamples } from "@/dashboard/automation-demo";
import { isVersionConflict } from "@/dashboard/automation-requests";
import { automationsConnected } from "@/dashboard/automation-source";
import { emailName, emailSteps } from "@/dashboard/automation-workflow";
import { emailTiming } from "@/dashboard/automation-words";
import { getAutomation, saveEmail, type AutomationDetail } from "@/dashboard/automations-api";
import { api } from "@/lib/api";
import { automationEmailHref } from "@/lib/editor-routes";
import type { ApiPublication } from "@/lib/publication";
import type { NewsletterDesign } from "./model";
import { WelcomeWorkspace } from "./newsletter-workspace";

const stepsHref = (automationId: string, stepId?: string) =>
  `/dashboard/automations/${encodeURIComponent(automationId)}?view=steps${stepId ? "&step=" + encodeURIComponent(stepId) : ""}`;

/** The welcome email's builder, on one email of an automation. */
export function AutomationEmailEditor({ publicationId, automationId, stepId }: { publicationId: string; automationId: string; stepId: string }) {
  const router = useRouter();
  const [loaded, setLoaded] = useState<{ publication: ApiPublication; automation: AutomationDetail }>();
  const [error, setError] = useState("");
  /** What the next save is based on, when someone else saved after this page opened. */
  const newest = useRef<AutomationDetail>(undefined);
  useEffect(() => {
    let active = true;
    api<ApiPublication>("/publications/" + publicationId)
      .then(async (publication) => {
        if (!automationsConnected) openSamples(publicationId, publication.name);
        const automation = await getAutomation(publicationId, automationId);
        if (!active) return;
        newest.current = undefined;
        setLoaded({ publication, automation });
      })
      .catch((problem: Error) => { if (active) setError(problem.message); });
    return () => { active = false; };
  }, [publicationId, automationId]);

  const email = loaded?.automation.emails[stepId];
  if (error || (loaded && !email)) return (
    <main className={shell.recoveryScreen}>
      <h1>This email couldn’t be opened</h1>
      <p role="alert">{error || "It is not in this automation anymore."}</p>
      <Link href={error ? "/dashboard/automations" : stepsHref(automationId)}>Back to the automation</Link>
    </main>
  );
  if (!loaded || !email) return <EditorLoading />;
  const { publication, automation } = loaded;
  const { graph, names } = automation;
  const steps = emailSteps(graph);
  const href = stepsHref(automationId, stepId);

  async function save(design: NewsletterDesign) {
    const from = newest.current ?? automation;
    try {
      await saveEmail(publicationId, from, stepId, { design });
    } catch (problem) {
      if (!isVersionConflict(problem)) throw problem;
      const now = await getAutomation(publicationId, automationId);
      if (!emailSteps(now.graph).some((step) => step.id === stepId))
        throw new Error("Someone else removed this email from the automation. Your work is still on this page, so you can copy it.");
      newest.current = now;
      if (now.emails[stepId]?.emailRevisionId !== from.emails[stepId]?.emailRevisionId)
        throw new Error("Someone else changed this email. Your work is still here and not saved. Save again to use yours instead.");
      // Only other parts of the automation changed, so this email can be saved on top of that.
      await saveEmail(publicationId, now, stepId, { design });
    }
    router.push(href);
  }
  return (
    // Next keeps this page after leaving it. A newer version of the email starts it again.
    <WelcomeWorkspace key={automation.revision} href={href} publication={publication} design={email.design} save={save}
      labels={{
        back: "Back to the automation", trail: [automation.name, emailTiming(graph, stepId, names)], start: "Start your email",
        save: "Save and go back", name: emailName(graph, stepId),
      }}
      picker={(canLeave) => (
        <select aria-label="Email of this automation" value={stepId} onChange={(event) => {
          if (canLeave()) router.push(automationEmailHref(publicationId, automationId, event.target.value));
        }}>
          {steps.map((step) => <option key={step.id} value={step.id}>{emailName(graph, step.id)} of {steps.length}</option>)}
        </select>
      )} />
  );
}
