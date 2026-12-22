import { api } from "@/lib/api";
import type { NewsletterDesign } from "@/content/model";

export interface EmailTemplateSummary {
  id: string;
  catalogKey?: string | null;
  name: string;
  description: string | null;
  version?: number;
  hasUnsavedChanges?: boolean;
  updatedAt?: string;
  source?: { templateId: string } | null;
}

export const publicationTemplatesUrl = (publicationId: string) =>
  "/publications/" + publicationId + "/templates";

export async function readEmailTemplate(templateId: string, publicationId?: string) {
  if (publicationId) {
    const { saved } = await api<{ saved: NewsletterDesign }>(
      publicationTemplatesUrl(publicationId) + "/" + templateId,
    );
    return saved;
  }
  const { design } = await api<{ design: NewsletterDesign }>("/templates/" + templateId);
  return design;
}

export async function listEmailTemplates(publicationId: string) {
  const [catalog, mine] = await Promise.all([
    api<{ items: EmailTemplateSummary[] }>("/templates?kind=email"),
    api<{ items: EmailTemplateSummary[] }>(publicationTemplatesUrl(publicationId)),
  ]);
  return {
    catalog: catalog.items.filter(({ catalogKey }) => catalogKey !== "blank"),
    blank: catalog.items.find(({ catalogKey }) => catalogKey === "blank"),
    mine: mine.items,
  };
}
