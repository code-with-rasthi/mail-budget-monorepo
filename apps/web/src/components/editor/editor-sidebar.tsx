import { useState, type ReactNode } from "react";
import { DraggableElement, EditorDragScope, LayerEndTarget, useLayerDrag } from "./editor-drag";
import { websiteTemplates } from "@/puck/website/templates/registry";
import { useWebsiteTemplate } from "./website-template-context";
import { WebsiteTemplateDialog } from "./website-template-dialog";
import { UploadsPanel } from "./uploads-panel";
import type { CatalogSection, WebsiteTemplate } from "@/puck/website/templates/template-model";
import type { WebsiteCopySummary } from "./website-copies";
import { EditorIcon, type IconName } from "./editor-icon";
import type { EditorPanels } from "./phone-panels";
import type { EditorBlockOption, EditorTemplate } from "./editor-model";
import { postWidgets, publicationWidgets } from "@/puck/newsletter/widgets";
import type { EmailDetails } from "@/puck/newsletter/model";
import type { EditorMode, EditorTab, MockLayer, MockPage } from "./mock-data";
import type { WebsitePage } from "./workspace-model";
import { MY_ACCOUNT } from "./my-account-model";
import type { PageAction } from "./page-dialog";
import styles from "./editor-shell.module.css";

const navigation: { id: EditorTab; label: string; icon: IconName }[] = [
  { id: "pages", label: "Pages", icon: "pages" },
  { id: "templates", label: "Templates", icon: "templates" },
  { id: "elements", label: "Elements", icon: "elements" },
  { id: "modals", label: "Modals", icon: "section" },
  { id: "texts", label: "Texts", icon: "text" },
  { id: "uploads", label: "Uploads", icon: "upload" },
];
/** Closes whichever panel covers the canvas on a phone. */
export function PhonePanelBar({ panels }: { panels: EditorPanels }) {
  if (!panels.phone || !(panels.open.side || panels.open.settings)) return null;
  return (
    <div className={styles.phonePanelBar}>
      <button type="button" onClick={() => panels.setSide(false)}>
        <span aria-hidden="true">×</span> Close {panels.open.settings ? "settings" : "panel"}
      </button>
    </div>
  );
}

export function NavigationRail({
  tab,
  panels,
  onTab,
  emailOnly = false,
  newsletter = false,
  websiteModals = false,
  footer,
}: {
  tab: EditorTab;
  panels: EditorPanels;
  onTab: (tab: EditorTab) => void;
  emailOnly?: boolean;
  newsletter?: boolean;
  websiteModals?: boolean;
  footer?: ReactNode;
}) {
  return (
    <nav className={styles.rail} aria-label="Editor navigation">
      <div className={styles.railTop}>
        {navigation.filter((item) =>
          (websiteModals || item.id !== "modals") &&
          (!emailOnly || item.id !== "templates") &&
          (!newsletter || item.id !== "texts")
        ).map((item) => {
          const selected = panels.open.side && (tab === item.id || newsletter && tab === "texts" && item.id === "elements");
          const label = newsletter && item.id === "pages" ? "Sections" : emailOnly && item.id === "pages" ? "Layers" : item.label;
          return (
          <button
            type="button"
            key={item.id}
            className={`${styles.railButton} ${selected ? styles.railActive : ""}`}
            aria-pressed={selected}
            aria-controls="editor-side-panel"
            title={label}
            onClick={() => onTab(item.id)}
          >
            <EditorIcon name={newsletter && item.id === "pages" ? "section" : item.icon} />
            <span>{label}</span>
          </button>
          );
        })}
        {panels.phone && (
          <button
            type="button"
            className={`${styles.railButton} ${panels.open.settings ? styles.railActive : ""}`}
            aria-pressed={panels.open.settings}
            onClick={() => panels.setSettings(!panels.open.settings)}
          >
            <EditorIcon name="settings" />
            <span>Settings</span>
          </button>
        )}
      </div>
      <div className={styles.railBottom}>
        {footer ?? <span className={styles.helpIcon} title="Publinn editor">
          <EditorIcon name="help" size={16} />
        </span>}
      </div>
    </nav>
  );
}

type LayerTreeProps = {
  layers: MockLayer[];
  renderLayer?: (layer: MockLayer, depth: number, drag: ReturnType<typeof useLayerDrag>) => ReactNode;
  selectedId: string;
  onSelect: (layer: MockLayer) => void;
  depth?: number;
  rootDropTarget?: boolean;
  expandedItems: Record<string, boolean>;
  onExpand: (id: string, open: boolean) => void;
};

export function LayerRow({
  id, name, kind, slotLabel, depth = 0, selected, open, onSelect, onToggle, drag, dropTarget, hideDragHandle,
}: {
  id?: string;
  name: string;
  kind: IconName;
  slotLabel?: string;
  depth?: number;
  selected: boolean;
  open: boolean;
  onSelect: () => void;
  onToggle?: () => void;
  drag: ReturnType<typeof useLayerDrag>;
  hideDragHandle?: boolean;
  dropTarget?: { scope: string; zone: string; index: number; key: string; active: boolean };
}) {
  const indicator = id && drag?.target?.startsWith(`${id}:`)
    ? drag.target.slice(id.length + 1)
    : null;
  const className = [
    styles.layerRow,
    selected && styles.layerSelected,
    open && onToggle && styles.layerOpen,
    indicator === "before" && styles.layerDropBefore,
    indicator === "after" && styles.layerDropAfter,
    (dropTarget?.active || indicator === "inside") && styles.layerDropInside,
    id && drag?.source === id && styles.layerDragging,
  ].filter(Boolean).join(" ");
  return (
    <div
      className={className}
      style={{ paddingLeft: 9 + depth * 17 }}
      data-editor-drag-scope={dropTarget?.scope}
      data-layer-id={dropTarget ? undefined : id}
      data-layer-zone={dropTarget?.zone}
      data-layer-index={dropTarget?.index}
      data-layer-target={dropTarget?.key}
    >
      {id && drag && !drag.disabled && !hideDragHandle && (
        <button
          type="button"
          className={styles.layerDragHandle}
          disabled={!drag.canDrag(id)}
          title={`Drag ${name}`}
          aria-label={`Drag ${name}`}
          onPointerDownCapture={(event) => drag.begin(event, { id }, name)}
        >
          ⠿
        </button>
      )}
      <button
        type="button"
        className={styles.layerSelect}
        aria-label={`Select ${name}`}
        aria-pressed={selected}
        onClick={onSelect}
      >
        <EditorIcon name={kind} size={15} />
        <span>
          {name}
          {slotLabel && <small className={styles.slotLabel}>{slotLabel}</small>}
        </span>
      </button>
      {onToggle && (
        <button
          type="button"
          className={`${styles.layerExpand} ${open ? styles.chevronOpen : ""}`}
          aria-label={`${open ? "Collapse" : "Expand"} ${name}`}
          aria-expanded={open}
          onClick={onToggle}
        >
          <EditorIcon name="chevron" size={13} />
        </button>
      )}
    </div>
  );
}

export function LayerTree(props: LayerTreeProps) {
  return (
    <ul className={styles.layerTree}>
      <LayerRows {...props} />
    </ul>
  );
}

export function LayerRows({
  layers,
  renderLayer,
  selectedId,
  onSelect,
  depth = 0,
  rootDropTarget = depth === 0,
  expandedItems,
  onExpand,
}: LayerTreeProps) {
  const drag = useLayerDrag();
  return (
    <>
      {layers.map((layer) => {
        const open = expandedItems[layer.id] ?? false;
        const slots = drag?.slots(layer.id) ?? [];
        const children = !!layer.children?.length || !!slots.length;
        return (
          <li key={layer.id}>
            {renderLayer?.(layer, depth, drag) ?? <LayerRow
              id={layer.id}
              name={layer.name}
              kind={layer.kind}
              slotLabel={layer.slotLabel}
              depth={depth}
              selected={selectedId === layer.id}
              open={open}
              onSelect={() => onSelect(layer)}
              onToggle={children ? () => onExpand(layer.id, !open) : undefined}
              drag={drag}
            />}
            {children &&
              open &&
              (slots.length ? (
                slots.map((slot) => (
                  <div key={slot.key}>
                    {drag && (slots.length > 1 || !slot.ids.length) && (
                      <div
                        className={`${styles.layerDropSlot} ${drag.target === `${layer.id}:slot:${slot.key}` ? styles.layerDropInside : ""}`}
                        style={{ marginLeft: 15 + (depth + 1) * 17 }}
                        data-layer-zone={`${layer.id}:${slot.key}`}
                        data-layer-index={slot.ids.length}
                        data-layer-target={`${layer.id}:slot:${slot.key}`}
                      >
                        {slot.label}
                        {!slot.ids.length ? " (empty)" : ""}
                      </div>
                    )}
                    <LayerTree
                      renderLayer={renderLayer}
                      layers={(layer.children ?? []).filter((child) => slot.ids.includes(child.id))}
                      selectedId={selectedId}
                      onSelect={onSelect}
                      depth={depth + 1}
                      expandedItems={expandedItems}
                      onExpand={onExpand}
                    />
                  </div>
                ))
              ) : (
                <LayerTree
                  renderLayer={renderLayer}
                  layers={layer.children!}
                  selectedId={selectedId}
                  onSelect={onSelect}
                  depth={depth + 1}
                  expandedItems={expandedItems}
                  onExpand={onExpand}
                />
              ))}
          </li>
        );
      })}
      {rootDropTarget && (
        <li>
          <LayerEndTarget />
        </li>
      )}
    </>
  );
}

const globalLayouts = [
  { target: "part:header", label: "Header", icon: "section" },
  { target: "part:footer", label: "Footer", icon: "footer" },
  { target: "article-template", label: "Article Page", icon: "posts" },
  { target: MY_ACCOUNT, label: "My account", icon: "person" },
] as const;

type GlobalLayoutTarget = (typeof globalLayouts)[number]["target"];

function PagesPanel({
  mode,
  page,
  selectedId,
  onLayer,
  expandedItems,
  onExpand,
  details,
  onDetailsChange,
  onPage,
  pages,
  onAddPage,
  onPageAction,
  onGlobalLayout,
}: {
  mode: EditorMode;
  page: MockPage;
  selectedId: string;
  onLayer: (layer: MockLayer) => void;
  expandedItems: Record<string, boolean>;
  onExpand: (id: string, open: boolean) => void;
  details?: EmailDetails;
  onDetailsChange?: (patch: Partial<EmailDetails>) => void;
  onPage?: (id?: string) => void;
  pages?: WebsitePage[];
  onAddPage?: () => void;
  onPageAction?: (action: PageAction, id: string) => void;
  onGlobalLayout?: (target: GlobalLayoutTarget) => void;
}) {
  const [pagesOpen, setPagesOpen] = useState(true);
  const [layersOpen, setLayersOpen] = useState(true);
  return (
    <>
      <section
        className={styles.pagesSection}
        aria-label={mode === "website" ? "Website pages" : "Newsletter templates"}
      >
        <div className={styles.sectionHeading}>
          <button type="button" onClick={() => setPagesOpen(!pagesOpen)} aria-expanded={pagesOpen}>
            {mode === "website" ? "Pages" : "Newsletters"}
          </button>
          <button
            type="button"
            className={styles.addSmall}
            aria-label={mode === "website" ? "Add page" : "Add newsletter (coming later)"}
            disabled={!onAddPage}
            onClick={onAddPage}
            title={onAddPage ? "Add page" : "Additional newsletters come later"}
          >
            <EditorIcon name="plus" size={14} />
          </button>
        </div>
        {pagesOpen && (
          <div className={styles.pageList}>
            {(pages ?? [page]).map((item) => (
              <div className={styles.pageListItem} key={item.id}>
                <button
                  type="button"
                  className={`${styles.pageRow} ${item.id === page.id ? styles.pageActive : ""}`}
                  aria-current={item.id === page.id ? "page" : undefined}
                  aria-pressed={mode === "website" ? item.id === page.id && !selectedId : undefined}
                  title={`${item.name} - ${item.path}`}
                  onClick={() => onPage?.(item.id)}
                >
                  <EditorIcon
                    name={mode === "website" ? (item.path === "/" ? "home" : "pages") : "mail"}
                    size={14}
                  />
                  <span>{item.name}</span>
                  {item.id === page.id && <span className={styles.activePageDot} />}
                </button>
                {onPageAction && (
                  <details
                    className={styles.pageMenu}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.currentTarget.open = false;
                        event.currentTarget.querySelector("summary")?.focus();
                      }
                    }}
                  >
                    <summary
                      aria-label={`Actions for ${item.name}`}
                      title={`Actions for ${item.name}`}
                    >
                      ...
                    </summary>
                    <div className={styles.pageMenuItems}>
                      {(["rename", "duplicate", "delete"] as const).map((action) => (
                        <button
                          type="button"
                          key={action}
                          disabled={action === "delete" && item.path === "/"}
                          title={
                            action === "delete" && item.path === "/"
                              ? "The home page cannot be deleted"
                              : undefined
                          }
                          onClick={(event) => {
                            event.currentTarget.closest("details")?.removeAttribute("open");
                            onPageAction(action, item.id);
                          }}
                        >
                          {action === "rename"
                            ? "Rename / URL"
                            : action === "duplicate"
                              ? "Duplicate"
                              : "Delete"}
                        </button>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
      {mode === "website" && onGlobalLayout && (
        <section className={styles.pagesSection} aria-label="Globals">
          <h2 className={`${styles.sectionHeading} ${styles.globalsHeading}`}>Globals</h2>
          <div className={styles.pageList}>
            {globalLayouts.map(({ target, label, icon }) => {
              const active = page.id === target;
              return (
                <button
                  key={target}
                  type="button"
                  className={`${styles.pageRow} ${active ? styles.pageActive : ""}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => onGlobalLayout(target)}
                >
                  <EditorIcon name={icon} size={14} />
                  <span>{label}</span>
                  {active && <span className={styles.activePageDot} />}
                </button>
              );
            })}
          </div>
        </section>
      )}
      {details && onDetailsChange && (
        <section className={styles.emailDetails} aria-label="Email details">
          <h2>Email details</h2>
          <label>
            Subject
            <input
              aria-label="Email subject"
              value={details.subject}
              maxLength={200}
              onChange={(event) => onDetailsChange({ subject: event.target.value })}
            />
          </label>
          <label>
            Preview text
            <textarea
              aria-label="Email preview text"
              rows={2}
              value={details.preheader}
              maxLength={300}
              onChange={(event) => onDetailsChange({ preheader: event.target.value })}
            />
          </label>
        </section>
      )}
      <section className={styles.layersSection} aria-label="Page layers">
        <div className={styles.sectionHeading}>
          <button
            type="button"
            aria-expanded={layersOpen}
            onClick={() => setLayersOpen(!layersOpen)}
          >
            Layers
          </button>
          <span className={styles.layerCount}>{page.layers.length}</span>
        </div>
        {layersOpen && (
          <LayerTree
            layers={page.layers}
            selectedId={selectedId}
            onSelect={onLayer}
            expandedItems={expandedItems}
            onExpand={onExpand}
          />
        )}
      </section>
      <div className={styles.sidebarFoot}>
        <span className={styles.tinyDot} />
        {mode === "website" ? "Website" : "Newsletter"} structure
      </div>
    </>
  );
}

function TemplatesPanel({
  template,
  onPreset,
  onSectionLibrary,
  sectionCatalog,
  onSectionInsert,
  onCreateWebsite,
  onOpenWebsite,
  savedCopies,
  currentWebsiteId,
  currentWebsiteName,
}: {
  onCreateWebsite?: (id: string, name: string) => void;
  onOpenWebsite?: (id: string) => void;
  savedCopies?: WebsiteCopySummary[];
  currentWebsiteId?: string;
  currentWebsiteName?: string;
  template: EditorTemplate;
  onPreset?: (id: string) => void;
  onSectionLibrary?: (initial?: string) => void;
  sectionCatalog?: CatalogSection[];
  onSectionInsert?: (id: string, index?: number) => void;
}) {
  const design = useWebsiteTemplate();
  const presets = design?.presets ?? [];
  const [choice, setChoice] = useState<WebsiteTemplate | null>(null),
    [error, setError] = useState("");
  const websiteTemplatesPanel = (
    <>
      <div className={styles.libraryHeading}>
        <h2>Templates</h2>
        <p>Your editable starting point.</p>
      </div>
      <div className={`${styles.templateCard} ${styles.templateSelected}`}>
        <div className={`${styles.templateThumbnail} ${styles[template.tone]}`} aria-hidden="true">
          <div className={styles.thumbnailNav} />
          <div className={styles.thumbnailHero} />
          <div className={styles.thumbnailCards}>
            <i />
            <i />
            <i />
          </div>
        </div>
        <div className={styles.templateCaption}>
          <span>
            <strong>{template.name}</strong>
            <small>{template.description}</small>
          </span>
          <EditorIcon name="check" size={14} />
        </div>
      </div>
      {onCreateWebsite && (
        <>
          <h3>Your websites</h3>
          <p className={styles.libraryNote}>Editing: {currentWebsiteName ?? template.name}</p>
          {(savedCopies ?? [])
            .filter((copy) => copy.id !== currentWebsiteId)
            .map((copy) => (
              <button
                type="button"
                className={styles.openSectionLibrary}
                key={copy.id}
                onClick={() => {
                  try {
                    onOpenWebsite?.(copy.id);
                  } catch (failure) {
                    setError(
                      failure instanceof Error
                        ? failure.message
                        : "The website could not be opened.",
                    );
                  }
                }}
              >
                Open {copy.name}
              </button>
            ))}
          {error && <p role="alert">{error}</p>}
          <h3>Default templates</h3>
          {websiteTemplates.list().map((item) => (
            <div className={styles.templateCard} key={item.id}>
              <div className={styles.templateCaption}>
                <span>
                  <strong>{item.name}</strong>
                  <small>{item.description}</small>
                </span>
              </div>
              <div className={styles.presetList}>
                <a href={item.previewHref} target="_blank" rel="noopener noreferrer">
                  Preview template ↗
                </a>
                <button type="button" onClick={() => setChoice(item)}>
                  Create website copy
                </button>
              </div>
            </div>
          ))}
          {choice && (
            <WebsiteTemplateDialog
              template={choice}
              onClose={() => setChoice(null)}
              onCreate={(name) => onCreateWebsite(choice.id, name)}
            />
          )}
        </>
      )}
      {onPreset && !onSectionInsert && (
        <>
          <p className={styles.libraryNote}>Each insertion creates an independent copy.</p>
          <div className={styles.presetList}>
            {presets.map((preset) => (
              <button type="button" key={preset.id} onClick={() => onPreset(preset.id)}>
                + {preset.name}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
  return (
    <div className={styles.libraryPanel}>
      {onSectionLibrary && onSectionInsert && sectionCatalog ? (
        <>
          <SectionTemplatesPanel
            items={sectionCatalog}
            onInsert={onSectionInsert}
            onPreview={onSectionLibrary}
          />
          <details className={styles.websiteTemplatesDisclosure}>
            <summary>Website templates</summary>
            {websiteTemplatesPanel}
          </details>
        </>
      ) : websiteTemplatesPanel}
    </div>
  );
}

function SectionTemplatesPanel({ items, onInsert, onPreview }: {
  items: CatalogSection[];
  onInsert: (id: string, index?: number) => void;
  onPreview: (id: string) => void;
}) {
  const drag = useLayerDrag();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [error, setError] = useState("");
  const categories = [...new Set(items.map((item) => item.category))];
  const query = search.trim().toLowerCase();
  const matches = items.filter((item) =>
    (!category || item.category === category) &&
    `${item.name} ${item.description} ${item.category} ${item.templateName}`.toLowerCase().includes(query),
  );
  const insert = (id: string, index?: number) => {
    try {
      onInsert(id, index);
      setError("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The section could not be added.");
    }
  };
  return (
    <>
      <h2 className={styles.sectionTemplatesTitle}>Section templates</h2>
      <div className={styles.sectionSearch}>
        <EditorIcon name="search" size={14} />
        <input
          type="search"
          aria-label="Search sections"
          placeholder="Search sections"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {categories.length > 1 && (
        <div className={styles.sectionFilters} aria-label="Section categories">
          {["", ...categories].map((item) => (
            <button type="button" key={item} aria-pressed={category === item} onClick={() => setCategory(item)}>
              {item || "All"}
            </button>
          ))}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {!matches.length && <p className={styles.libraryNote}>No sections match this search.</p>}
      {categories.map((group) => {
        const sections = matches.filter((item) => item.category === group);
        if (!sections.length) return null;
        const visible = category || query ? sections : sections.slice(0, 2);
        return (
          <section key={group} className={styles.templateGroup}>
            <header>
              <h3>{group}</h3>
              {visible.length < sections.length && (
                <button type="button" onClick={() => setCategory(group)}>See all</button>
              )}
            </header>
            <div className={styles.sectionTemplatesGrid}>
              {visible.map((item) => (
                <div key={item.id} className={styles.sectionTemplateCard}>
                  <button
                    type="button"
                    className={styles.sectionTemplateAdd}
                    aria-label={`Add ${item.name}`}
                    title={`Drag to the canvas or click to add ${item.name}`}
                    onPointerDownCapture={(event) => drag?.begin(event, { type: "Section" }, item.name, {
                      insertPageSection: (index) => insert(item.id, index),
                    })}
                    onClick={() => insert(item.id)}
                  >
                    {/* Bundled section previews. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={item.preview} alt="" draggable={false} loading="lazy" />
                    <span>{item.name}</span>
                  </button>
                  <button
                    type="button"
                    className={styles.sectionTemplatePreview}
                    aria-label={`Preview ${item.name}`}
                    title={`Preview ${item.name}`}
                    onClick={() => onPreview(item.id)}
                  >
                    <EditorIcon name="play" size={12} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}

type ElementGroup = {
  title: string;
  blocks: EditorBlockOption[];
  drag: ReturnType<typeof useLayerDrag>;
  commonTypes?: ReadonlySet<string>;
};

function ElementGroups({
  blocks, additionalGroup, render, emailPalette = false,
}: {
  blocks: EditorBlockOption[];
  additionalGroup?: ElementGroup;
  render: (blocks: EditorBlockOption[]) => ReactNode;
  emailPalette?: boolean;
}) {
  if (!additionalGroup) return render(blocks);
  const groups = new Map<string, EditorBlockOption[]>();
  for (const block of additionalGroup.blocks) {
    const title = Object.hasOwn(postWidgets, block.type) ? "Post widgets" :
      Object.hasOwn(publicationWidgets, block.type) ? "Publication widgets" : additionalGroup.title;
    if (!groups.has(title)) groups.set(title, []);
    groups.get(title)!.push(block);
  }
  const commonTypes = additionalGroup.commonTypes;
  const contentGroups = emailPalette ? [
    { title: "Text", blocks: blocks.filter((block) => block.kind === "text") },
    { title: "Everything else", blocks: blocks.filter((block) => block.kind !== "text") },
  ] : commonTypes ? [
    { title: "Common elements", blocks: blocks.filter((block) => commonTypes.has(block.type)) },
    { title: "Article Content", blocks: blocks.filter((block) => !commonTypes.has(block.type)) },
  ] : [{ title: "Content blocks", blocks }];
  return (
    <>
      {contentGroups.filter(({ blocks }) => blocks.length > 0).map(({ title, blocks }) => (
        <section key={title} aria-label={title}>
          <h3 className={styles.elementGroupHeading}>{title}</h3>
          {render(blocks)}
        </section>
      ))}
      {Array.from(groups, ([title, items]) => (
        <section key={title} aria-label={title}>
          <h3 className={styles.elementGroupHeading}>{title}</h3>
          <EditorDragScope value={additionalGroup.drag}>
            {render(items)}
          </EditorDragScope>
        </section>
      ))}
    </>
  );
}

export function ElementsPanel({
  blocks,
  onInsert,
  newsletter,
  note,
  additionalGroup,
  emailPalette = false,
}: {
  blocks: EditorBlockOption[];
  onInsert: (type: string) => void;
  newsletter: boolean;
  note?: string;
  additionalGroup?: ElementGroup;
  emailPalette?: boolean;
}) {
  const [search, setSearch] = useState("");
  const matches = (item: EditorBlockOption) =>
    item.type !== "Slide" && item.type !== "RichText" &&
    `${item.name} ${item.description}`.toLowerCase().includes(search.toLowerCase());
  const items = blocks.filter(matches);
  const group = additionalGroup && { ...additionalGroup, blocks: additionalGroup.blocks.filter(matches) };
  return (
    <div className={styles.libraryPanel}>
      <div className={styles.libraryHeading}>
        <h2>Elements</h2>
        {!emailPalette && <p>The building blocks of your publication.</p>}
      </div>
      <input
        className={styles.searchInput}
        aria-label="Search elements"
        placeholder="Search elements…"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <ElementGroups blocks={items} additionalGroup={group} emailPalette={emailPalette} render={(items) => (
        <div className={styles.elementGrid}>
          {items.map((item) => (
            <DraggableElement
              type={item.type}
              key={item.type}
              label={item.name}
              className={styles.elementCard}
              onInsert={onInsert}
            >
              <span>
                <EditorIcon name={item.kind} size={emailPalette ? 18 : 24} />
              </span>
              <strong>{item.name}</strong>
            </DraggableElement>
          ))}
        </div>
      )} />
      {!items.length && !group?.blocks.length && <p className={styles.libraryNote}>No elements found.</p>}
      <p className={styles.libraryNote}>
        {note ??
          (newsletter
            ? "Select Columns and choose a destination column in the inspector. Headers, footers, and column layouts stay outside email layout columns."
            : "Drag onto the canvas. Click to add inside the selected container, or after the selected block.")}
      </p>
    </div>
  );
}

export function TextsPanel({
  blocks,
  onInsert,
  additionalGroup,
}: {
  blocks: EditorBlockOption[];
  onInsert: (type: string) => void;
  additionalGroup?: ElementGroup;
}) {
  const isText = (item: EditorBlockOption) => item.kind === "text" && item.type !== "RichText";
  return (
    <div className={styles.libraryPanel}>
      <div className={styles.libraryHeading}>
        <h2>Texts</h2>
      </div>
      <ElementGroups
        blocks={blocks.filter(isText)}
        additionalGroup={additionalGroup && { ...additionalGroup, blocks: additionalGroup.blocks.filter(isText) }}
        render={(items) => (
          <div>
            {items.map((item, index) => (
              <DraggableElement
                type={item.type}
                key={item.type}
                className={styles.textCard}
                label={item.name}
                onInsert={onInsert}
              >
                <span className={index === 0 ? styles.sampleheading : styles.sampleparagraph}>
                  {item.name}
                </span>
                <small>{item.description}</small>
              </DraggableElement>
            ))}
          </div>
        )}
      />
      <p className={styles.libraryNote}>Edit text on the canvas or in the inspector.</p>
    </div>
  );
}
export function EditorSidebar({
  tab,
  mode,
  page,
  selectedId,
  template,
  blocks,
  onLayer,
  onInsert,
  expandedItems,
  onExpand,
  details,
  onDetailsChange,
  websiteTools,
  onPreset,
  onSectionLibrary,
  sectionCatalog,
  onSectionInsert,
  onAsset,
  onPage,
  pages,
  onAddPage,
  onPageAction,
  onGlobalLayout,
  onCreateWebsite,
  onOpenWebsite,
  savedCopies,
  currentWebsiteId,
  currentWebsiteName,
  onSignInModal,
  signInModalActive,
}: {
  onCreateWebsite?: (id: string, name: string) => void;
  onOpenWebsite?: (id: string) => void;
  savedCopies?: WebsiteCopySummary[];
  currentWebsiteId?: string;
  currentWebsiteName?: string;
  onSignInModal?: () => void;
  signInModalActive?: boolean;
  websiteTools?: ReactNode;
  onPreset?: (id: string) => void;
  onSectionLibrary?: (initial?: string) => void;
  sectionCatalog?: CatalogSection[];
  onSectionInsert?: (id: string, index?: number) => void;
  onAsset?: (src: string) => void;
  onPage?: (id?: string) => void;
  pages?: WebsitePage[];
  onAddPage?: () => void;
  onPageAction?: (action: PageAction, id: string) => void;
  onGlobalLayout?: (target: GlobalLayoutTarget) => void;
  tab: EditorTab;
  mode: EditorMode;
  page: MockPage;
  selectedId: string;
  template: EditorTemplate;
  blocks: EditorBlockOption[];
  onLayer: (layer: MockLayer) => void;
  onInsert: (type: string) => void;
  expandedItems: Record<string, boolean>;
  onExpand: (id: string, open: boolean) => void;
  details?: EmailDetails;
  onDetailsChange?: (patch: Partial<EmailDetails>) => void;
}) {
  return (
    <aside
      id="editor-side-panel"
      className={styles.sidebar}
      aria-label={`${tab === "pages" ? "Pages and layers" : tab.charAt(0).toUpperCase() + tab.slice(1)} panel`}
    >
      {tab === "pages" && websiteTools}
      {tab === "pages" ? (
        <PagesPanel
          mode={mode}
          page={page}
          selectedId={selectedId}
          onLayer={onLayer}
          expandedItems={expandedItems}
          onExpand={onExpand}
          details={details}
          onDetailsChange={onDetailsChange}
          onPage={onPage}
          pages={pages}
          onAddPage={onAddPage}
          onPageAction={onPageAction}
          onGlobalLayout={onGlobalLayout}
        />
      ) : tab === "templates" ? (
        <TemplatesPanel
          template={template}
          onCreateWebsite={onCreateWebsite}
          onOpenWebsite={onOpenWebsite}
          savedCopies={savedCopies}
          currentWebsiteId={currentWebsiteId}
          currentWebsiteName={currentWebsiteName}
          onPreset={onPreset}
          onSectionLibrary={onSectionLibrary}
          sectionCatalog={sectionCatalog}
          onSectionInsert={onSectionInsert}
        />
      ) : tab === "elements" ? (
        <ElementsPanel blocks={blocks} onInsert={onInsert} newsletter={mode === "newsletter"} />
      ) : tab === "modals" ? (
        <div className={styles.libraryPanel}>
          <div className={styles.libraryHeading}>
            <h2>Modals</h2>
          </div>
          <div className={styles.elementGrid}>
            <button
              type="button"
              className={`${styles.elementCard} ${styles.modalCard} ${signInModalActive ? styles.elementSelected : ""}`}
              onClick={onSignInModal}
              aria-pressed={signInModalActive}
            >
              <span><EditorIcon name="section" size={24} /></span>
              <strong>Sign-in modal</strong>
            </button>
          </div>
        </div>
      ) : tab === "texts" ? (
        <TextsPanel blocks={blocks} onInsert={onInsert} />
      ) : (
        <UploadsPanel onAsset={onAsset} />
      )}
    </aside>
  );
}
