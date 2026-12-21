import { api } from "@/lib/api";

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
