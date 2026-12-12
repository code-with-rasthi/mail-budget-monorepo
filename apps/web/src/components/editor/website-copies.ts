import { validWorkspace, type Workspace, type StorageLike } from "./workspace-model.ts";

export const WEBSITE_COPIES_KEY = "budgetly:website-copies:v1";
export type WebsiteCopySummary = { id: string; name: string; templateId: string; savedAt: string };
type SavedCopy = WebsiteCopySummary & { workspace: Workspace };
/** Archive on switching, not on each keystroke. The existing workspace repository
 * still owns the active draft, conflict checks and backups. */
export function createWebsiteCopiesRepository(storage: StorageLike) {
  const read = (): SavedCopy[] => {
    const raw = storage.getItem(WEBSITE_COPIES_KEY);
    if (!raw) return [];
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new Error("Saved website copies need recovery. Your current website was kept.");
    }
    if (
      !Array.isArray(value) ||
      !value.every(
        (item) =>
          item &&
          typeof item.id === "string" &&
          typeof item.name === "string" &&
          typeof item.savedAt === "string" &&
          validWorkspace(item.workspace) &&
          item.id === item.workspace.instanceId,
      )
    )
      throw new Error("Saved website copies need recovery. Your current website was kept.");
    return value;
  };
  return {
    list(): WebsiteCopySummary[] {
      return read().map(({ id, name, templateId, savedAt }) => ({ id, name, templateId, savedAt }));
    },
    get(id: string): Workspace {
      const item = read().find((copy) => copy.id === id);
      if (!item) throw new Error("This website copy is unavailable.");
      return structuredClone(item.workspace);
    },
    save(workspace: Workspace) {
      if (!workspace.instanceId || !validWorkspace(workspace))
        throw new Error("This website could not be saved as a copy.");
      const copies = read(),
        next = copies.filter((copy) => copy.id !== workspace.instanceId);
      next.unshift({
        id: workspace.instanceId,
        name: workspace.websiteName ?? workspace.pages.find((page) => page.path === "/")!.name,
        templateId: workspace.templateId,
        savedAt: new Date().toISOString(),
        workspace: structuredClone(workspace),
      });
      storage.setItem(WEBSITE_COPIES_KEY, JSON.stringify(next));
    },
  };
}

export function saveWebsiteSwitch(
  storage: StorageLike,
  current: Workspace,
  next: Workspace,
  saveActive: (workspace: Workspace) => void,
) {
  if (!validWorkspace(next)) throw new Error("The selected website could not be validated.");
  const copies = createWebsiteCopiesRepository(storage);
  copies.save(current);
  saveActive(next);
  return copies.list();
}
