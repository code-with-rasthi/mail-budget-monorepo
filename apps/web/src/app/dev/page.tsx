import Link from "next/link";
import { localDraftsHref } from "@/lib/editor-routes";

export const metadata = { title: "Developer links", robots: { index: false, follow: false } };

/** Developer shortcuts to the editor and template previews; not linked from the app. */
export default function DevLinks() {
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-16">
      <h1 className="text-3xl font-semibold">Budgetly</h1>
      <Link className="underline" href="/editor">
        Open the editor interface
      </Link>
      <a className="underline" href={localDraftsHref}>
        Local drafts
      </a>
      <Link className="underline" href="/content">
        Write articles and preview email/web content
      </Link>
      <Link className="underline" href="/preview">
        View the original Puck preview
      </Link>
      <section aria-labelledby="templates-title" className="mt-6 flex flex-col gap-3">
        <h2 id="templates-title" className="text-xl font-semibold">
          Templates
        </h2>
        <article className="flex flex-col gap-3 rounded-xl border border-slate-200 p-6">
          <h3 className="text-lg font-semibold">Cloudline</h3>
          <p>Review the default Home, About, Newsletter archive and Article designs.</p>
          <Link className="underline" href="/templates/cloudline">
            Preview Cloudline template →
          </Link>
          <Link className="underline" href="/templates/cloudline/about">
            Preview About page →
          </Link>
          <Link className="underline" href="/templates/cloudline/services">
            Preview Services page →
          </Link>
          <Link className="underline" href="/templates/cloudline/newsletter">
            Preview newsletter archive →
          </Link>
          <Link className="underline" href="/templates/cloudline/articles/dummy-article-1">
            Preview article template →
          </Link>
        </article>
      </section>
    </main>
  );
}
