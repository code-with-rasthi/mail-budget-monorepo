import s from "./dashboard.module.css";

export function EmailTemplateThumbnail({ name, html }: { name: string; html: string }) {
  return (
    <span className={s.emailTemplateVisual} aria-hidden="true">
      <span className={s.emailTemplateThumbnail}>
        <iframe
          title={name + " thumbnail"}
          tabIndex={-1}
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={html.replace("</head>", "<style>html{scrollbar-width:none}</style></head>")}
        />
      </span>
    </span>
  );
}
