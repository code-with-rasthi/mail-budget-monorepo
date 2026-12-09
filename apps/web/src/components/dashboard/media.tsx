"use client";
import { useState } from "react";
import Image from "next/image";
import { useDashboard } from "@/dashboard/store";
import { demoDate, formatDate, makeId, type Asset } from "@/dashboard/model";
import { Icon } from "./icon";
import {
  Button,
  DemoNote,
  Empty,
  Field,
  Modal,
  PageIntro,
  Pagination,
  Panel,
  Search,
  Tabs,
} from "./ui";
import s from "./dashboard.module.css";
function UploadAsset({ onClose }: { onClose: () => void }) {
  const { publication, setState, notify, record } = useDashboard();
  const [file, setFile] = useState<{ name: string; url: string; size: string } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  async function select(selected?: File) {
    setFile(null);
    setError("");
    if (!selected) return;
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(selected.type))
      return setError("Choose a PNG, JPG, WebP or GIF image.");
    if (selected.size > 10 * 1024 * 1024)
      return setError("This image is too large. Choose a file smaller than 10 MB.");
    setLoading(true);
    try {
      const url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Could not read file"));
        reader.readAsDataURL(selected);
      });
      setFile({
        name: selected.name,
        url,
        size:
          selected.size >= 1024 * 1024
            ? (selected.size / 1024 / 1024).toFixed(1) + " MB"
            : Math.max(1, Math.round(selected.size / 1024)) + " KB",
      });
    } catch {
      setError("The image could not be read. Please select it again.");
    } finally {
      setLoading(false);
    }
  }
  function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file) return;
    const data = new FormData(e.currentTarget);
    const name = String(data.get("name")).trim();
    if (!name) return setError("Give this asset a name.");
    const asset: Asset = {
      id: makeId("asset"),
      publicationId: publication.id,
      name,
      url: file.url,
      kind: "Image",
      size: file.size,
      alt: String(data.get("alt")).trim(),
      date: demoDate,
    };
    setState((st) => ({ ...st, assets: [asset, ...st.assets] }));
    record("Added “" + name + "” to the demo media library.");
    notify("Image added to the demo library. No file was uploaded to a server.");
    onClose();
  }
  return (
    <Modal title="Add an image" onClose={onClose}>
      <form onSubmit={save}>
        <label className={s.uploadArea}>
          <Icon name="upload" size={30} />
          <strong>Select a file to preview</strong>
          <p>PNG, JPG, WebP or GIF · Maximum 10 MB</p>
          <input
            type="file"
            aria-label="Select image"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={(e) => select(e.target.files?.[0])}
          />
        </label>
        {loading && (
          <p role="status" className={s.muted}>
            Preparing preview…
          </p>
        )}
        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
        {file && (
          <>
            <div className={s.filePreview}>
              <Image
                width={1200}
                height={800}
                unoptimized
                src={file.url}
                alt="Selected local file preview"
              />
              <p>
                {file.name} · {file.size}
              </p>
            </div>
            <Field label="Asset name">
              <input
                key={file.name}
                name="name"
                required
                maxLength={150}
                defaultValue={file.name.replace(/\.[^.]+$/, "")}
              />
            </Field>
            <Field
              label="Alternative text"
              hint="Describe what the image communicates for readers using a screen reader."
            >
              <input name="alt" maxLength={300} placeholder="A short description of this image" />
            </Field>
          </>
        )}
        <DemoNote>
          The selected image stays in this browser’s memory and is lost on refresh.
        </DemoNote>
        <div className={s.formActions}>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!file || loading}>
            Add to demo library
          </Button>
        </div>
      </form>
    </Modal>
  );
}
export function MediaScreen() {
  const { publication, assets, setState, notify } = useDashboard();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const [sort, setSort] = useState("date");
  const [view, setView] = useState("grid");
  const [page, setPage] = useState(1);
  const [upload, setUpload] = useState(false);
  const [detail, setDetail] = useState<Asset | null>(null);
  const [remove, setRemove] = useState<Asset | null>(null);
  const filtered = assets.filter(
    (a) =>
      (filter === "All" || a.kind === filter) &&
      (a.name + " " + a.alt).toLowerCase().includes(query.trim().toLowerCase()),
  );
  filtered.sort((a, b) =>
    sort === "name" ? a.name.localeCompare(b.name) : b.date.localeCompare(a.date),
  );
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / 9)));
  function saveDetail(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!detail) return;
    const data = new FormData(e.currentTarget);
    const name = String(data.get("name")).trim();
    if (!name) return;
    setState((st) => ({
      ...st,
      assets: st.assets.map((a) =>
        a.id === detail.id && a.publicationId === publication.id
          ? { ...a, name, alt: String(data.get("alt")).trim() }
          : a,
      ),
    }));
    notify("Asset details updated in this demo.");
    setDetail(null);
  }
  return (
    <>
      <PageIntro description="A home for the images and files that bring your stories to life.">
        <Button variant="primary" onClick={() => setUpload(true)}>
          <Icon name="upload" size={15} />
          Add media
        </Button>
      </PageIntro>
      <div className={s.toolbar}>
        <Tabs
          items={[
            { label: "All assets", value: "All", count: assets.length },
            { label: "Images", value: "Image" },
            { label: "Documents", value: "Document" },
          ]}
          value={filter}
          onChange={(v) => {
            setFilter(v);
            setPage(1);
          }}
        />
        <Search
          value={query}
          onChange={(v) => {
            setQuery(v);
            setPage(1);
          }}
          placeholder="Search media"
        />
      </div>
      <div className={s.toolbar}>
        <p className={s.muted}>
          {filtered.length} assets in {publication.name}
        </p>
        <div className={s.actions}>
          <select
            className={s.select}
            aria-label="Sort media"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          >
            <option value="date">Newest first</option>
            <option value="name">Name: A–Z</option>
          </select>
          <Button
            aria-label="Grid view"
            aria-pressed={view === "grid"}
            onClick={() => setView("grid")}
          >
            <Icon name="grid" size={15} />
          </Button>
          <Button
            aria-label="List view"
            aria-pressed={view === "list"}
            onClick={() => setView("list")}
          >
            <Icon name="list" size={15} />
          </Button>
        </div>
      </div>
      {filtered.length ? (
        <>
          <div className={view === "grid" ? s.mediaGrid : s.assetList}>
            {filtered.slice((currentPage - 1) * 9, currentPage * 9).map((asset) => (
              <button
                key={asset.id}
                type="button"
                className={s.assetCard}
                onClick={() => setDetail(asset)}
              >
                <Image width={1200} height={800} unoptimized src={asset.url} alt={asset.alt} />
                <span className={s.assetInfo}>
                  <strong>{asset.name}</strong>
                  <small>
                    {asset.kind} · {asset.size} · {formatDate(asset.date)}
                  </small>
                </span>
                <span className={s.srOnly}>View asset details</span>
              </button>
            ))}
          </div>
          <div style={{ marginTop: 18 }}>
            <Pagination page={currentPage} total={filtered.length} size={9} onChange={setPage} />
          </div>
        </>
      ) : (
        <Panel>
          <Empty
            title={query ? "No matching media" : "Make room for something beautiful"}
            description={
              filter === "Document"
                ? "There are no sample documents. This demo supports local image previews; document uploads need backend storage."
                : "Add an image or adjust the filters to find an existing asset."
            }
          >
            <Button
              onClick={() => {
                setFilter("All");
                setQuery("");
              }}
            >
              Show all assets
            </Button>
            <Button variant="primary" onClick={() => setUpload(true)}>
              Add an image
            </Button>
          </Empty>
        </Panel>
      )}
      <DemoNote>
        Bundled preview assets and locally selected files are separate from the existing editors’
        media.
      </DemoNote>
      {upload && <UploadAsset onClose={() => setUpload(false)} />}
      {detail && (
        <Modal title="Asset details" onClose={() => setDetail(null)}>
          <Image
            width={1200}
            height={800}
            unoptimized
            className={s.assetDetailImage}
            src={detail.url}
            alt={detail.alt}
          />
          <form onSubmit={saveDetail}>
            <Field label="Asset name">
              <input name="name" defaultValue={detail.name} required maxLength={150} />
            </Field>
            <Field label="Alternative text">
              <input name="alt" defaultValue={detail.alt} maxLength={300} />
            </Field>
            <p className={s.muted}>
              {detail.kind} · {detail.size} · Added {formatDate(detail.date)}
            </p>
            <div className={s.formActions}>
              <Button
                variant="danger"
                onClick={() => {
                  setRemove(detail);
                  setDetail(null);
                }}
              >
                Remove
              </Button>
              <Button type="submit" variant="primary">
                Save details
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {remove && (
        <Modal title="Remove this demo asset?" onClose={() => setRemove(null)}>
          <p className={s.muted}>
            “{remove.name}” will leave this dashboard library. The original bundled asset remains
            available to the editors.
          </p>
          <div className={s.formActions}>
            <Button onClick={() => setRemove(null)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                setState((st) => ({
                  ...st,
                  assets: st.assets.filter(
                    (a) => a.id !== remove.id || a.publicationId !== publication.id,
                  ),
                }));
                setRemove(null);
                notify("Asset removed from this demo library.");
              }}
            >
              Remove asset
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
