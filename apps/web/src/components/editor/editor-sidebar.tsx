import { useState, type ReactNode } from "react";
import { DraggableElement, EditorDragScope, LayerEndTarget, useLayerDrag } from "./editor-drag";
import { websiteTemplates } from "@/puck/website/templates/registry";
import { useWebsiteTemplate } from "./website-template-context";
import { WebsiteTemplateDialog } from "./website-template-dialog";
import type { WebsiteTemplate } from "@/puck/website/templates/template-model";
import type { WebsiteCopySummary } from "./website-copies";
import { EditorIcon, type IconName } from "./editor-icon";
import type { EditorBlockOption, EditorTemplate } from "./editor-model";
import type { EmailDetails } from "@/puck/newsletter/model";
import type { EditorMode, EditorTab, MockLayer, MockPage } from "./mock-data";
import type { WebsitePage } from "./workspace-model";
import type { PageAction } from "./page-dialog";
import styles from "./editor-shell.module.css";

const navigation: { id: EditorTab; label: string; icon: IconName }[] = [
  { id: "pages", label: "Pages", icon: "pages" },
  { id: "templates", label: "Templates", icon: "templates" },
  { id: "elements", label: "Elements", icon: "elements" },
  { id: "texts", label: "Texts", icon: "text" },
  { id: "uploads", label: "Uploads", icon: "upload" },
];
export function NavigationRail({
  tab,
  panelOpen,
  onTab,
  emailOnly = false,
}: {
  tab: EditorTab;
  panelOpen: boolean;
  onTab: (tab: EditorTab) => void;
  emailOnly?: boolean;
}) {
  return (
    <nav className={styles.rail} aria-label="Editor navigation">
      <div className={styles.railTop}>
        {navigation.filter((item) => !emailOnly || item.id !== "templates").map((item) => (
          <button
            type="button"
            key={item.id}
            className={`${styles.railButton} ${tab === item.id && panelOpen ? styles.railActive : ""}`}
            aria-pressed={tab === item.id && panelOpen}
            aria-controls="editor-side-panel"
            title={emailOnly && item.id === "pages" ? "Layers" : item.label}
            onClick={() => onTab(item.id)}
          >
            <EditorIcon name={item.icon} />
            <span>{emailOnly && item.id === "pages" ? "Layers" : item.label}</span>
          </button>
        ))}
      </div>
      <div className={styles.railBottom}>
        <span className={styles.helpIcon} title="Budgetly editor">
          <EditorIcon name="help" size={16} />
        </span>
      </div>
    </nav>
  );
}

export function LayerTree({
  layers,
  selectedId,
  onSelect,
  depth = 0,
  rootDropTarget = depth === 0,
  expandedItems,
  onExpand,
}: {
  layers: MockLayer[];
  selectedId: string;
  onSelect: (layer: MockLayer) => void;
  depth?: number;
  rootDropTarget?: boolean;
  expandedItems: Record<string, boolean>;
  onExpand: (id: string, open: boolean) => void;
}) {
  const drag = useLayerDrag();
  return (
    <ul className={styles.layerTree}>
      {layers.map((layer) => {
        const open = expandedItems[layer.id] ?? false;
        const slots = drag?.slots(layer.id) ?? [];
        const children = !!layer.children?.length || !!slots.length;
        const indicator = drag?.target?.startsWith(`${layer.id}:`)
          ? drag.target.slice(layer.id.length + 1)
          : null;
        return (
          <li key={layer.id}>
            <div
              className={`${styles.layerRow} ${selectedId === layer.id ? styles.layerSelected : ""} ${open && children ? styles.layerOpen : ""} ${indicator === "before" ? styles.layerDropBefore : indicator === "after" ? styles.layerDropAfter : indicator === "inside" ? styles.layerDropInside : ""} ${drag?.source === layer.id ? styles.layerDragging : ""}`}
              style={{ paddingLeft: 9 + depth * 17 }}
              data-layer-id={layer.id}
            >
              {drag && !drag.disabled && (
                <button
                  type="button"
                  className={styles.layerDragHandle}
                  disabled={!drag.canDrag(layer.id)}
                  title={`Drag ${layer.name}`}
                  aria-label={`Drag ${layer.name}`}
                  onPointerDownCapture={(event) => drag.begin(event, { id: layer.id }, layer.name)}
                >
                  ⠿
                </button>
              )}
              <button
                type="button"
                className={styles.layerSelect}
                aria-label={`Select ${layer.name}`}
                aria-pressed={selectedId === layer.id}
                onClick={() => onSelect(layer)}
              >
                <EditorIcon name={layer.kind} size={15} />
                <span>
                  {layer.name}
                  {layer.slotLabel && <small className={styles.slotLabel}>{layer.slotLabel}</small>}
                </span>
              </button>
              {children && (
                <button
                  type="button"
                  className={`${styles.layerExpand} ${open ? styles.chevronOpen : ""}`}
                  aria-label={`${open ? "Collapse" : "Expand"} ${layer.name}`}
                  aria-expanded={open}
                  onClick={() => onExpand(layer.id, !open)}
                >
                  <EditorIcon name="chevron" size={13} />
                </button>
              )}
            </div>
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
    </ul>
  );
}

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
}) {
  const design = useWebsiteTemplate();
  const sectionCatalog = design?.sections ?? [],
    presets = design?.presets ?? [];
  const [choice, setChoice] = useState<WebsiteTemplate | null>(null),
    [error, setError] = useState("");
  return (
    <div className={styles.libraryPanel}>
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
      <p className={styles.libraryNote}>
        {onPreset
          ? "Insert a reusable section below. Each insertion is an independent copy."
          : "Currently editing this starter template. More template choices come later."}
      </p>
      {onSectionLibrary ? (
        <div className={styles.sectionPresetList}>
          <button
            type="button"
            className={styles.openSectionLibrary}
            onClick={() => onSectionLibrary()}
          >
            Browse section library ↗
          </button>
          {sectionCatalog.map((preset) => (
            <button type="button" key={preset.id} onClick={() => onSectionLibrary(preset.id)}>
              {/* Bundled section screenshots are already optimized WebP assets. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={preset.preview} alt={`${preset.name} preview`} loading="lazy" />
              <span>{preset.name}</span>
            </button>
          ))}
        </div>
      ) : (
        onPreset && (
          <div className={styles.presetList}>
            {presets.map((preset) => (
              <button type="button" key={preset.id} onClick={() => onPreset(preset.id)}>
                + {preset.name}
              </button>
            ))}
          </div>
        )
      )}
    </div>
  );
}

type ElementGroup = {
  title: string;
  blocks: EditorBlockOption[];
  drag: ReturnType<typeof useLayerDrag>;
};

function ElementGroups({
  blocks, additionalGroup, render,
}: {
  blocks: EditorBlockOption[];
  additionalGroup?: ElementGroup;
  render: (blocks: EditorBlockOption[]) => ReactNode;
}) {
  if (!additionalGroup) return render(blocks);
  return (
    <>
      {!!blocks.length && (
        <section aria-label="Content blocks">
          <h3 className={styles.elementGroupHeading}>Content blocks</h3>
          {render(blocks)}
        </section>
      )}
      {!!additionalGroup.blocks.length && (
        <section aria-label={additionalGroup.title}>
          <h3 className={styles.elementGroupHeading}>{additionalGroup.title}</h3>
          <EditorDragScope value={additionalGroup.drag}>
            {render(additionalGroup.blocks)}
          </EditorDragScope>
        </section>
      )}
    </>
  );
}

export function ElementsPanel({
  blocks,
  onInsert,
  newsletter,
  note,
  additionalGroup,
}: {
  blocks: EditorBlockOption[];
  onInsert: (type: string) => void;
  newsletter: boolean;
  note?: string;
  additionalGroup?: ElementGroup;
}) {
  const [search, setSearch] = useState("");
  const matches = (item: EditorBlockOption) =>
    item.type !== "Slide" &&
    `${item.name} ${item.description}`.toLowerCase().includes(search.toLowerCase());
  const items = blocks.filter(matches);
  const group = additionalGroup && { ...additionalGroup, blocks: additionalGroup.blocks.filter(matches) };
  return (
    <div className={styles.libraryPanel}>
      <div className={styles.libraryHeading}>
        <h2>Elements</h2>
        <p>The building blocks of your publication.</p>
      </div>
      <input
        className={styles.searchInput}
        aria-label="Search elements"
        placeholder="Search elements…"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <ElementGroups blocks={items} additionalGroup={group} render={(items) => (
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
                <EditorIcon name={item.kind} size={24} />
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
            ? "Select Two columns and choose Left or Right in the inspector to add to that column. Headers, footers, and new column layouts stay outside columns."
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
  const isText = (item: EditorBlockOption) => item.kind === "text";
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
export function UploadsPanel({
  website,
  onAsset,
}: {
  website: boolean;
  onAsset?: (src: string) => void;
}) {
  const design = useWebsiteTemplate();
  return (
    <div className={styles.libraryPanel}>
      <div className={styles.libraryHeading}>
        <h2>Uploads</h2>
        <p>
          {website
            ? `${design?.name ?? "Website"} template assets. Select an Image or Logo to replace its source.`
            : "A home for your favorite visuals."}
        </p>
      </div>
      {website && (
        <div className={styles.assetGrid}>
          {(design?.assets ?? []).map(({ id, name, src }) => (
            <button
              type="button"
              key={id}
              disabled={!onAsset}
              onClick={() => onAsset?.(src)}
              title={onAsset ? `Use ${name}` : "Select an Image or Logo first"}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt={name} />
              <span>{name}</span>
            </button>
          ))}
        </div>
      )}
      <div className={styles.uploadPlaceholder}>
        <span className={styles.uploadIcon}>
          <EditorIcon name="upload" size={24} />
        </span>
        <strong>Your library starts here</strong>
        <p>For now, add images by URL in the inspector.</p>
        <button type="button" disabled title="Uploads will be connected in a later step">
          Upload files <EditorIcon name="plus" size={13} />
        </button>
      </div>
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
  onAsset,
  onPage,
  pages,
  onAddPage,
  onPageAction,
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
  websiteTools?: ReactNode;
  onPreset?: (id: string) => void;
  onSectionLibrary?: (initial?: string) => void;
  onAsset?: (src: string) => void;
  onPage?: (id?: string) => void;
  pages?: WebsitePage[];
  onAddPage?: () => void;
  onPageAction?: (action: PageAction, id: string) => void;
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
        />
      ) : tab === "elements" ? (
        <ElementsPanel blocks={blocks} onInsert={onInsert} newsletter={mode === "newsletter"} />
      ) : tab === "texts" ? (
        <TextsPanel blocks={blocks} onInsert={onInsert} />
      ) : (
        <UploadsPanel website={mode === "website"} onAsset={onAsset} />
      )}
    </aside>
  );
}
