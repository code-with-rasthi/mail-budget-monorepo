import type { Data } from "@puckeditor/core";

export type PageSeo = {
  seoTitle: string;
  seoDescription: string;
  sharingImageUrl: string;
  allowIndexing: boolean;
};

/** Keep the editor's previews and published page metadata on the same fallbacks. */
export function pageMetadataText({
  pageName,
  path,
  seoTitle,
  seoDescription,
  publicationName,
  publicationDescription,
}: {
  pageName: string;
  path: string;
  seoTitle?: string | null;
  seoDescription?: string | null;
  publicationName?: string;
  publicationDescription?: string | null;
}) {
  const baseTitle = seoTitle || (path === "/" ? publicationName || pageName : pageName);
  return {
    title: path !== "/" && publicationName ? `${baseTitle} · ${publicationName}` : baseTitle,
    description: seoDescription || publicationDescription || undefined,
  };
}

export function sharingImageUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048) return;
  try {
    const url = new URL(value);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password)
      return url.href;
  } catch {
    return;
  }
}

export function pageSeo(data: Data): PageSeo {
  const props: Record<string, unknown> | undefined = data.root.props;
  return {
    seoTitle: typeof props?.seoTitle === "string" ? props.seoTitle.trim().slice(0, 200) : "",
    seoDescription: typeof props?.seoDescription === "string" ? props.seoDescription.trim().slice(0, 500) : "",
    sharingImageUrl: sharingImageUrl(props?.sharingImageUrl) ?? "",
    allowIndexing: props?.allowIndexing !== false,
  };
}
