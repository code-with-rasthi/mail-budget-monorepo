import { useState, type ReactNode } from "react";
import { cloudlinePresets } from "@/puck/website/templates/cloudline/document";
import { sectionCatalog } from "@/puck/website/section-library";
import { cloudlineAssets } from "@/puck/website/templates/cloudline/assets";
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
  mode,
  tab,
  panelOpen,
  onTab,
  onMode,
}: {
  mode: EditorMode;
  tab: EditorTab;
  panelOpen: boolean;
  onTab: (tab: EditorTab) => void;
  onMode: (mode: EditorMode) => void;
}) {
  return (
    <nav className={styles.rail} aria-label="Editor navigation">
      <div className={styles.railTop}>
        {navigation.map((item) => (
          <button
            type="button"
            key={item.id}
            className={`${styles.railButton} ${tab === item.id && panelOpen ? styles.railActive : ""}`}
            aria-pressed={tab === item.id && panelOpen}
            aria-controls="editor-side-panel"
            title={item.label}
            onClick={() => onTab(item.id)}
          >
            <EditorIcon name={item.icon} />
            <span>{item.label}</span>
          </button>
        ))}
      </div>
      <div className={styles.railBottom}>
        {(["website", "newsletter"] as const).map((item) => (
          <button
            type="button"
            key={item}
            className={`${styles.railButton} ${mode === item ? styles.railActive : ""}`}
            aria-pressed={mode === item}
            title={`${item === "website" ? "Website" : "Newsletter"} editor`}
            onClick={() => onMode(item)}
          >
            <EditorIcon name={item === "website" ? "pages" : "templates"} />
            <span>{item === "website" ? "Website" : "Newsletter"}</span>
          </button>
        ))}
        <span className={styles.railSeparator} />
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
  expandedItems,
  onExpand,
}: {
  layers: MockLayer[];
  selectedId: string;
  onSelect: (layer: MockLayer) => void;
  depth?: number;
  expandedItems: Record<string, boolean>;
  onExpand: (id: string, open: boolean) => void;
}) {
  return (
    <ul className={styles.layerTree}>
      {layers.map((layer) => {
        const open = expandedItems[layer.id] ?? false;
        const children = !!layer.children?.length;
        return (
          <li key={layer.id}>
            <div
              className={`${styles.layerRow} ${selectedId === layer.id ? styles.layerSelected : ""} ${open && children ? styles.layerOpen : ""}`}
              style={{ paddingLeft: 9 + depth * 17 }}
            >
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
            {children && open && (
              <LayerTree
                layers={layer.children!}
                selectedId={selectedId}
                onSelect={onSelect}
                depth={depth + 1}
                expandedItems={expandedItems}
                onExpand={onExpand}
              />
            )}
          </li>
        );
      })}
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
}: {
  template: EditorTemplate;
  onPreset?: (id: string) => void;
  onSectionLibrary?: (initial?: string) => void;
}) {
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
            {cloudlinePresets.map((preset) => (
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

export function ElementsPanel({
  blocks,
  onInsert,
  newsletter,
  note,
}: {
  blocks: EditorBlockOption[];
  onInsert: (type: string) => void;
  newsletter: boolean;
  note?: string;
}) {
  const [search, setSearch] = useState("");
  const items = blocks.filter((item) =>
    `${item.name} ${item.description}`.toLowerCase().includes(search.toLowerCase()),
  );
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
      <div className={styles.elementGrid}>
        {items.map((item) => (
          <button
            type="button"
            key={item.type}
            aria-label={`Add ${item.name}`}
            className={styles.elementCard}
            title={item.description}
            onClick={() => onInsert(item.type)}
          >
            <span>
              <EditorIcon name={item.kind} size={24} />
            </span>
            <strong>{item.name}</strong>
          </button>
        ))}
      </div>
      {!items.length && <p className={styles.libraryNote}>No elements found.</p>}
      <p className={styles.libraryNote}>
        {note ??
          (newsletter
            ? "Select Two columns and choose Left or Right in the inspector to add to that column. Headers, footers, and new column layouts stay outside columns."
            : "Click to add inside the selected container, or after the selected block.")}
      </p>
    </div>
  );
}
export function TextsPanel({
  blocks,
  onInsert,
}: {
  blocks: EditorBlockOption[];
  onInsert: (type: string) => void;
}) {
  return (
    <div className={styles.libraryPanel}>
      <div className={styles.libraryHeading}>
        <h2>Texts</h2>
        <p>Find the right words. Make them yours.</p>
      </div>
      {blocks
        .filter((block) => block.kind === "text")
        .map((item, index) => (
          <button
            type="button"
            key={item.type}
            className={styles.textCard}
            aria-label={`Add ${item.name}`}
            onClick={() => onInsert(item.type)}
          >
            <span className={index === 0 ? styles.sampleheading : styles.sampleparagraph}>
              {item.name}
            </span>
            <small>{item.description}</small>
          </button>
        ))}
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
  return (
    <div className={styles.libraryPanel}>
      <div className={styles.libraryHeading}>
        <h2>Uploads</h2>
        <p>
          {website
            ? "Cloudline template assets. Select an Image or Logo to replace its source."
            : "A home for your favorite visuals."}
        </p>
      </div>
      {website && (
        <div className={styles.assetGrid}>
          {Object.entries(cloudlineAssets).map(([name, src]) => (
            <button
              type="button"
              key={name}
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
}: {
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
