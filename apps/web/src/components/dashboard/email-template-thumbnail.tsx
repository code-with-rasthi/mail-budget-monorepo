import { withHiddenScrollbars } from "@/lib/preview-scrollbars";

export function EmailTemplateThumbnail({ name, html }: { name: string; html: string }) {
  return (
    <iframe
      title={name + " thumbnail"}
      aria-hidden="true"
      tabIndex={-1}
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={withHiddenScrollbars(html, { scrollable: false })}
    />
  );
}
