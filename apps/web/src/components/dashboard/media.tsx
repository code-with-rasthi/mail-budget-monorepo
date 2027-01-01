"use client";
import { useState } from "react";
import Image from "next/image";
import { useDashboard } from "@/dashboard/store";
import { formatDate } from "@/dashboard/model";
import { ResponsiveWebImage } from "../responsive-web-image";
import { PublicationEditorMediaProvider, useEditorMedia } from "../editor/editor-media";
import { ImageUploadArea } from "../editor/uploads-panel";
import { formatImageBytes, useMediaLibrary, type GalleryImage } from "../editor/use-media-library";
import { Icon } from "./icon";
import { Button, Empty, Modal, PageIntro, Panel, Search } from "./ui";
import s from "./dashboard.module.css";

export function MediaScreen() {
  const { publication } = useDashboard();
  return <PublicationEditorMediaProvider key={publication.id} publicationId={publication.id}>
    <PublicationMedia />
  </PublicationEditorMediaProvider>;
}

function PublicationMedia() {
  const { publication } = useDashboard();
  const media = useEditorMedia();
  const [query, setQuery] = useState("");
  const [view, setView] = useState("grid");
  const [upload, setUpload] = useState(false);
  const [detail, setDetail] = useState<GalleryImage>();
  const library = useMediaLibrary(media, query);
  const canUpload = publication.permissions?.includes("assets.upload") ?? true;

  return <>
    <PageIntro description={`Uploaded images for ${publication.name}.`}>
      {canUpload && <Button variant="primary" onClick={() => setUpload(true)}>
        <Icon name="upload" size={15} /> Add media
      </Button>}
    </PageIntro>
    <div className={s.toolbar}>
      <Search value={query} onChange={(value) => setQuery(value.slice(0, 255))} placeholder="Search media" />
      <div className={s.actions}>
        <Button aria-label="Grid view" aria-pressed={view === "grid"} onClick={() => setView("grid")}>
          <Icon name="grid" size={15} />
        </Button>
        <Button aria-label="List view" aria-pressed={view === "list"} onClick={() => setView("list")}>
          <Icon name="list" size={15} />
        </Button>
      </div>
    </div>
    {!!library.items.length && <div className={view === "grid" ? s.mediaGrid : s.assetList}>
      {library.items.map((asset) => <button key={asset.id} type="button" className={s.assetCard}
        onClick={() => setDetail(asset)}>
        <ResponsiveWebImage width={1200} height={800} src={asset.url} alt=""
          sizes={view === "grid" ? "auto, (max-width: 1000px) 50vw, 33vw" : "auto, 80px"} />
        <span className={s.assetInfo}>
          <strong>{asset.originalFilename || "Uploaded image"}</strong>
          <small>{formatImageBytes(asset.sizeBytes)} · {formatDate(asset.createdAt.slice(0, 10))}</small>
        </span>
      </button>)}
    </div>}
    {library.loading && <p role="status" className={s.muted}>Loading pictures…</p>}
    {library.error && <Panel>
      <p role="alert" className={s.error}>{library.error}</p>
      <Button onClick={library.nextCursor ? library.loadMore : library.refresh}>Retry</Button>
    </Panel>}
    {!library.items.length && !library.loading && !library.error && <Panel>
      <Empty title={query.trim() ? "No matching pictures" : "No uploaded pictures yet"}
        description={query.trim() ? "Try a different filename." : "Images uploaded here or in an editor appear in this library."}>
        {canUpload && !query.trim() && <Button variant="primary" onClick={() => setUpload(true)}>Add media</Button>}
      </Empty>
    </Panel>}
    {library.nextCursor && !library.error && <div className={s.toolbar}>
      <Button disabled={library.loading} onClick={library.loadMore}>Load more images</Button>
    </div>}
    {upload && <Modal title="Add media" onClose={() => setUpload(false)}>
      <ImageUploadArea onUploaded={() => { setQuery(""); library.refresh(); }} />
    </Modal>}
    {detail && <Modal title={detail.originalFilename || "Uploaded image"} onClose={() => setDetail(undefined)}>
      <Image width={1200} height={800} unoptimized className={s.assetDetailImage} src={detail.url} alt="" />
      <p className={s.muted}>{formatImageBytes(detail.sizeBytes)} · Added {formatDate(detail.createdAt.slice(0, 10))}</p>
    </Modal>}
  </>;
}
