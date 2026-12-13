"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { api, ApiError, safeNext, type Me, type MePublication } from "@/lib/api";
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
const STEPS = ["Your publication", "Website address", "Website design"];

// Screenshots bundled with the web app, for catalog designs that have no thumbnail yet.
const LOCAL_PREVIEWS: Record<string, string> = {
  cloudline: "/templates/cloudline/previews/hero.webp",
  logoipsum: "/templates/logoipsum/previews/hero.svg",
};
interface CatalogTemplate {
  id: string;
  catalogKey: string | null;
  name: string;
  description: string | null;
  thumbnailUrl: string | null;
}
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
        // A publication made earlier but not finished: pick up at the design step.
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
        <DesignStep publication={publication} onDone={() => router.replace(next)} />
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

function DesignStep({ publication, onDone }: { publication: MePublication; onDone: () => void }) {
  const [templates, setTemplates] = useState<CatalogTemplate[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"finish" | "skip" | null>(null);

  useEffect(() => {
    api<{ items: CatalogTemplate[] }>("/templates?kind=website")
      .then((r) => {
        setTemplates(r.items);
        setChosen(r.items[0]?.id ?? null);
      })
      .catch(() => setTemplates([]));
  }, []);

  async function finish(useTemplate: boolean) {
    setBusy(useTemplate ? "finish" : "skip");
    setError("");
    const base = "/publications/" + publication.id;
    try {
      if (useTemplate && chosen) {
        try {
          await api(base + "/website/apply-template", {
            method: "POST",
            body: { templateId: chosen },
          });
        } catch (err) {
          // The website already has pages (from an earlier try): keep them.
          if ((err as ApiError).status !== 409) throw err;
        }
      }
      await api(base, { method: "PATCH", body: { onboardingCompleted: true } });
      onDone();
    } catch (err) {
      setError((err as ApiError).message);
      setBusy(null);
    }
  }

  return (
    <>
      <AuthHeading title="Pick a look for your website">
        Start {publication.name} with a design. You can customise every page afterwards.
      </AuthHeading>
      {error && <FormAlert>{error}</FormAlert>}
      {templates === null ? (
        <Loading label="Loading designs…" />
      ) : templates.length ? (
        <div className={s.templateChoices} role="radiogroup" aria-label="Website design">
          {templates.map((t) => (
            <button
              type="button"
              key={t.id}
              role="radio"
              aria-checked={chosen === t.id}
              className={s.templateChoice}
              onClick={() => setChosen(t.id)}
            >
              <span className={s.templateThumb}>
                {(t.thumbnailUrl ?? LOCAL_PREVIEWS[t.catalogKey ?? ""]) ? (
                  // Catalog thumbnails can live on any host, so a plain img is used here.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={t.thumbnailUrl ?? LOCAL_PREVIEWS[t.catalogKey ?? ""]} alt="" />
                ) : (
                  <i>{t.name.slice(0, 1)}</i>
                )}
              </span>
              <strong>{t.name}</strong>
              {t.description && <small>{t.description}</small>}
            </button>
          ))}
        </div>
      ) : (
        <p className={s.muted}>No designs are available right now. You can choose one later.</p>
      )}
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
          disabled={!!busy || !chosen}
          aria-busy={busy === "finish"}
        >
          {busy === "finish" && <span className={s.spinner} aria-hidden="true" />}
          {busy === "finish" ? "Setting up…" : "Finish setup"}
        </button>
      </div>
    </>
  );
}
