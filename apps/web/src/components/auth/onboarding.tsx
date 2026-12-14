"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { api, ApiError, safeNext, type Me, type MePublication } from "@/lib/api";
import { imageProblem, uploadImage } from "@/lib/upload";
import { AuthHeading, FormAlert, Loading, SubmitButton, TextField } from "./shell";
import s from "./auth.module.css";

/** Root domain shown after a publication's subdomain. Hosting is configured later. */
const SITE_DOMAIN = process.env.NEXT_PUBLIC_SITE_DOMAIN ?? "mailbudget.app";
const CATEGORIES = [
  "Technology",
  "Business",
  "Culture",
  "Lifestyle",
  "Education",
  "Health",
  "Personal",
  "Other",
];
const STEPS = ["Your publication", "Website address", "Logo"];

type Availability =
  { state: "idle" | "checking" } | { state: "done"; available: boolean; reason?: string };

/** "Café Weekly!" → "cafe-weekly", trimmed to the API's 40-character limit. */
export function slugify(name: string) {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

const SLUG_MESSAGES: Record<string, string> = {
  invalid: "Use 3–40 lowercase letters, numbers and single hyphens.",
  reserved: "That address is reserved. Try another.",
  taken: "That address is already taken. Try another.",
};

export function Onboarding() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [me, setMe] = useState<Me | null>(null);
  const [step, setStep] = useState(0);
  const [details, setDetails] = useState({ name: "", description: "", category: "" });
  const [publication, setPublication] = useState<MePublication | null>(null);
  const [failed, setFailed] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    api<Me>("/auth/me")
      .then((user) => {
        if (!active) return;
        if (user.publications.some((p) => p.onboardingCompletedAt)) return router.replace(next);
        // A publication made earlier but not finished: pick up at the logo step.
        const unfinished = user.publications.find((p) => !p.onboardingCompletedAt);
        if (unfinished) {
          setPublication(unfinished);
          setStep(2);
        }
        setMe(user);
      })
      .catch((err: ApiError) => {
        if (active && err.status === 401) router.replace("/login?next=" + encodeURIComponent(next));
        else if (active) setFailed(err.message);
      });
    return () => {
      active = false;
    };
  }, [router, next, attempt]);

  if (failed)
    return (
      <>
        <FormAlert>{failed}</FormAlert>
        <button
          type="button"
          className={s.secondaryButton}
          onClick={() => {
            setFailed("");
            setAttempt((n) => n + 1);
          }}
        >
          Try again
        </button>
      </>
    );
  if (!me) return <Loading label="Getting things ready…" />;
  const firstName = me.name?.split(" ")[0];
  return (
    <>
      <ol className={s.steps} aria-label="Setup progress">
        {STEPS.map((label, i) => (
          <li key={label} data-state={i < step ? "done" : i === step ? "current" : "todo"}>
            <span>{i < step ? "✓" : i + 1}</span>
            {label}
          </li>
        ))}
      </ol>
      {step === 0 && (
        <DetailsStep
          greeting={firstName ? "Welcome, " + firstName + "!" : "Welcome to Mail Budget!"}
          value={details}
          onDone={(v) => {
            setDetails(v);
            setStep(1);
          }}
        />
      )}
      {step === 1 && (
        <AddressStep
          details={details}
          onBack={() => setStep(0)}
          onDone={(p) => {
            setPublication(p);
            setStep(2);
          }}
        />
      )}
      {step === 2 && publication && (
        <LogoStep publication={publication} onDone={() => router.replace(next)} />
      )}
    </>
  );
}

function DetailsStep({
  greeting,
  value,
  onDone,
}: {
  greeting: string;
  value: { name: string; description: string; category: string };
  onDone: (v: { name: string; description: string; category: string }) => void;
}) {
  const id = useId();
  const [error, setError] = useState("");
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    if (!name) return setError("Give your publication a name.");
    onDone({
      name,
      description: String(data.get("description") ?? "").trim(),
      category: String(data.get("category") ?? ""),
    });
  }
  return (
    <>
      <AuthHeading title={greeting}>
        Let’s set up your publication. You can change all of this later.
      </AuthHeading>
      <form className={s.form} onSubmit={submit}>
        <TextField
          label="Publication name"
          name="name"
          required
          maxLength={100}
          defaultValue={value.name}
          placeholder="The Morning Brief"
          error={error || undefined}
          autoFocus
        />
        <div className={s.field}>
          <label htmlFor={id + "-description"}>
            What’s it about? <em>Optional</em>
          </label>
          <textarea
            id={id + "-description"}
            name="description"
            maxLength={500}
            rows={3}
            defaultValue={value.description}
            placeholder="A short note on what readers can expect."
          />
        </div>
        <div className={s.field}>
          <label htmlFor={id + "-category"}>
            Category <em>Optional</em>
          </label>
          <select id={id + "-category"} name="category" defaultValue={value.category}>
            <option value="">Choose a category</option>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        <SubmitButton busy={false}>Continue</SubmitButton>
      </form>
    </>
  );
}

function AddressStep({
  details,
  onBack,
  onDone,
}: {
  details: { name: string; description: string; category: string };
  onBack: () => void;
  onDone: (p: MePublication) => void;
}) {
  const [slug, setSlug] = useState(() => slugify(details.name));
  // The API's answer, kept with the address it was for, so a stale answer is never shown.
  const [answer, setAnswer] = useState<{
    slug: string;
    available: boolean;
    reason?: string;
  } | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const check: Availability =
    slug.length < 3
      ? slug
        ? { state: "done", available: false, reason: "invalid" }
        : { state: "idle" }
      : answer?.slug === slug
        ? { state: "done", available: answer.available, reason: answer.reason }
        : { state: "checking" };

  // Ask the API whether the address is free, a moment after typing stops.
  useEffect(() => {
    if (slug.length < 3) return;
    let active = true;
    const timer = setTimeout(() => {
      api<{ available: boolean; reason?: string }>(
        "/publications/slug-availability?slug=" + encodeURIComponent(slug),
      )
        .then((r) => active && setAnswer({ slug, available: r.available, reason: r.reason }))
        // If the check itself fails, let the create request be the judge.
        .catch(() => active && setAnswer({ slug, available: true, reason: "unchecked" }));
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [slug]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (check.state !== "done" || !check.available) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api<MePublication>("/publications", {
        method: "POST",
        body: {
          name: details.name,
          slug,
          ...(details.description ? { description: details.description } : {}),
          ...(details.category ? { category: details.category } : {}),
          language: "en",
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      });
      onDone(created);
    } catch (err) {
      setError(err as ApiError);
      setBusy(false);
    }
  }

  const note =
    error?.field("slug") ??
    (check.state === "checking"
      ? "Checking…"
      : check.state === "done"
        ? check.available
          ? check.reason === "unchecked"
            ? "We couldn’t check this address right now. We’ll confirm it when you continue."
            : "Great, " + slug + "." + SITE_DOMAIN + " is available."
          : SLUG_MESSAGES[check.reason ?? "invalid"]
        : "Lowercase letters, numbers and hyphens.");
  const bad = !!error?.field("slug") || (check.state === "done" && !check.available);
  return (
    <>
      <AuthHeading title="Choose your address">
        This is where readers will find {details.name}. You can connect your own domain later.
      </AuthHeading>
      <form className={s.form} onSubmit={submit}>
        {error && !error.field("slug") && <FormAlert>{error.message}</FormAlert>}
        <div className={s.field}>
          <label htmlFor="publication-slug">Website address</label>
          <div className={s.slugInput} data-invalid={bad}>
            <input
              id="publication-slug"
              value={slug}
              onChange={(e) => {
                setError(null);
                setSlug(
                  e.target.value
                    .toLowerCase()
                    .replace(/[^a-z0-9-]/g, "")
                    .slice(0, 40),
                );
              }}
              aria-invalid={bad}
              aria-describedby="publication-slug-note"
              autoComplete="off"
              spellCheck={false}
              required
              autoFocus
            />
            <span>.{SITE_DOMAIN}</span>
          </div>
          <small
            id="publication-slug-note"
            aria-live="polite"
            className={
              bad
                ? s.fieldError
                : check.state === "done" && check.available && check.reason !== "unchecked"
                  ? s.fieldOk
                  : undefined
            }
          >
            {note}
          </small>
        </div>
        <div className={s.stepActions}>
          <button type="button" className={s.secondaryButton} onClick={onBack} disabled={busy}>
            Back
          </button>
          <SubmitButton busy={busy}>{busy ? "Creating…" : "Create publication"}</SubmitButton>
        </div>
      </form>
    </>
  );
}

function LogoStep({ publication, onDone }: { publication: MePublication; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(publication.logoUrl ?? null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"finish" | "skip" | null>(null);

  // Local previews are object URLs; free each one when it is replaced or the step closes.
  useEffect(() => {
    if (!preview?.startsWith("blob:")) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  function choose(chosen: File | undefined) {
    if (!chosen) return;
    const problem = imageProblem(chosen);
    setError(problem ?? "");
    if (problem) return;
    setFile(chosen);
    setPreview(URL.createObjectURL(chosen));
  }

  function clear() {
    setFile(null);
    setPreview(null);
    setError("");
    if (input.current) input.current.value = "";
  }

  async function finish(withLogo: boolean) {
    setBusy(withLogo ? "finish" : "skip");
    setError("");
    try {
      const body: { onboardingCompleted: true; logoAssetId?: string } = {
        onboardingCompleted: true,
      };
      if (withLogo && file) body.logoAssetId = (await uploadImage(publication.id, file)).id;
      await api("/publications/" + publication.id, { method: "PATCH", body });
      onDone();
    } catch (err) {
      setError((err as ApiError).message);
      setBusy(null);
    }
  }

  return (
    <>
      <AuthHeading title="Add your publication logo">
        It appears on {publication.name}&apos;s website and emails. You can change it later in
        Settings.
      </AuthHeading>
      {error && <FormAlert>{error}</FormAlert>}
      <div
        className={s.logoDrop}
        data-dragging={dragging || undefined}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          choose(e.dataTransfer.files[0]);
        }}
      >
        <span className={s.logoPreview}>
          {preview ? (
            // Previews are local blob: URLs or Cloudinary URLs, which next/image would need configuring for.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt={publication.name + " logo"} />
          ) : (
            <i aria-hidden="true">{publication.name.slice(0, 1).toUpperCase()}</i>
          )}
        </span>
        <div className={s.logoText}>
          <strong>{file ? file.name : preview ? "Current logo" : "Drop an image here"}</strong>
          <small>PNG, JPG, WebP or GIF, up to 5 MB. A square image works best.</small>
          <div className={s.logoButtons}>
            <button
              type="button"
              className={s.secondaryButton}
              onClick={() => input.current?.click()}
              disabled={!!busy}
            >
              {preview ? "Choose another" : "Choose image"}
            </button>
            {file && (
              <button type="button" className={s.textButton} onClick={clear} disabled={!!busy}>
                Remove
              </button>
            )}
          </div>
        </div>
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          hidden
          aria-label="Publication logo"
          onChange={(e) => choose(e.target.files?.[0])}
        />
      </div>
      <div className={s.stepActions}>
        <button
          type="button"
          className={s.secondaryButton}
          onClick={() => finish(false)}
          disabled={!!busy}
        >
          {busy === "skip" ? "Finishing…" : "Skip for now"}
        </button>
        <button
          type="button"
          className={s.primaryButton}
          onClick={() => finish(true)}
          disabled={!!busy || !file}
          aria-busy={busy === "finish"}
        >
          {busy === "finish" && <span className={s.spinner} aria-hidden="true" />}
          {busy === "finish" ? "Uploading…" : "Finish setup"}
        </button>
      </div>
    </>
  );
}
