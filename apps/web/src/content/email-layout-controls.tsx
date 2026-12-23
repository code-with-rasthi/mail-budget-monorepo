import { ColorField, Disclosure, Numeric, SelectField, TextField } from "../components/editor/style-inspector";
import type { NewsletterProps } from "../puck/newsletter/model";
import { DIVIDER_LABEL_LIMIT } from "./model";
import styles from "./newsletter-editor.module.css";
import { normalizedEmailStyle } from "../puck/newsletter/render";
import { isEmailWidget, widgetNames } from "../puck/newsletter/widgets";
import { PostColumnsControls } from "./post-columns-controls";
import {
  SOCIAL_DISPLAYS, SOCIAL_ICON_TONES, SOCIAL_PLATFORMS, socialIconSize,
  type SocialDisplay, type SocialIconTone,
} from "../puck/newsletter/social-links";

export function EmailLayoutControls({ type, value, onChange }: {
  type: string;
  value: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
}) {
  if (type === "EmailSpacer") return (
    <Disclosure title="Spacing" initialOpen>
      <Numeric label="Height" min={1} max={200} unit="px" value={Number(value.size ?? 24)}
        onChange={(size) => onChange({ size })} />
    </Disclosure>
  );
  if (isEmailWidget(type)) {
    const link = type === "EmailUnsubscribe" || type === "EmailReadOnline";
    return <Disclosure title={link ? "Link" : "Dynamic content"} initialOpen>
      {link && <TextField label="Link text" value={String(value.label ?? "")} placeholder={widgetNames[type]}
        onChange={(label) => onChange({ label: label.slice(0, 200) })} />}
      <p className={styles.formattingHint}>
        {type === "EmailUnsubscribe" ? "The unsubscribe URL is assigned per subscriber." :
          type === "EmailReadOnline" ? "Appears when the article has a public URL." :
          type === "EmailDate" ? "Shows the publication date once the post is published." :
          "Uses the current post or publication. Missing information is omitted from the email."}
      </p>
    </Disclosure>;
  }

  if (type === "EmailColumns") return <PostColumnsControls value={value} emailOnly onChange={onChange} />;

  if (type === "EmailDivider") {
    return (
      <Disclosure title="Divider label" initialOpen>
        <TextField label="Label" value={String(value.label ?? "")} placeholder="Optional"
          onChange={(label) => onChange({ label: label.slice(0, DIVIDER_LABEL_LIMIT) })} />
      </Disclosure>
    );
  }

  if (type !== "EmailSocialLinks") return null;
  const social = value as NewsletterProps["EmailSocialLinks"];
  const style = normalizedEmailStyle(social.style);
  return (
    <>
      <Disclosure title="Social profiles" initialOpen>
        {SOCIAL_PLATFORMS.map(({ id, label }) => (
          <TextField key={id} label={label + " URL"} value={social.profiles?.[id] ?? ""} placeholder="https://"
            onChange={(href) => onChange({ profiles: { ...social.profiles, [id]: href } })} />
        ))}
      </Disclosure>
      <Disclosure title="Link appearance" initialOpen>
        <SelectField label="Show" value={social.display} options={[...SOCIAL_DISPLAYS]}
          onChange={(display) => onChange({ display: display as SocialDisplay })} />
        {social.display !== "Text only" && <>
          <SelectField label="Icon tone" value={social.iconTone} options={[...SOCIAL_ICON_TONES]}
            onChange={(iconTone) => onChange({ iconTone: iconTone as SocialIconTone })} />
          <Numeric label="Icon size" value={socialIconSize(social.iconSize)} min={12} max={40} unit="px"
            onChange={(iconSize) => onChange({ iconSize })} />
        </>}
        <Numeric label="Link border width" value={style.borderWidth} min={0} max={12} unit="px"
          onChange={(borderWidth) => onChange({ style: { ...social.style, borderWidth } })} />
        <ColorField label="Link border colour" value={social.style.borderColor}
          onChange={(borderColor) => onChange({ style: { ...social.style, borderColor } })} />
        <Numeric label="Link corner radius" value={style.radius} min={0} max={40} unit="px"
          onChange={(radius) => onChange({ style: { ...social.style, radius } })} />
      </Disclosure>
    </>
  );
}
