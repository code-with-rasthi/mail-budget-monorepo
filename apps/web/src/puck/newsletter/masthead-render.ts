import { contentImageUrl, escapeContent } from "../../content/render.ts";
import { EMAIL_FOOTER_BRAND, type EmailFooterPublication } from "./footer.ts";
import { MASTHEAD_HEIGHT, mastheadVisual, type EmailMasthead } from "./masthead.ts";
import type { EmailHeaderImage } from "./model";
import type { BlockStyle } from "../../components/editor/mock-data";
import { borderWidthCss, borderWidths } from "../shared/border.ts";
import { paddingDeclaration, paddingPixels } from "../shared/padding.ts";

export function mastheadAssets(settings: EmailMasthead, image: EmailHeaderImage, publication: EmailFooterPublication | undefined,
  options: { baseUrl?: string; web?: boolean; allowLocal?: boolean }) {
  const url = (value: unknown) => contentImageUrl(value, options);
  const photo = settings.mode === "photo" ? url(image.src) : null;
  const logo = settings.logoSource === "publication" ? url(publication?.logoUrl)
    : settings.logoSource === "custom" ? url(settings.logoSrc) : null;
  const logoName = settings.logoSource === "publication" ? publication?.name || "Your publication" : settings.logoAlt;
  const lineLogo = settings.showLine ? url(settings.lineLogoSrc) : null;
  return {
    photo, logo, logoName, lineLogo, ...mastheadVisual(settings, photo),
    invalidPhoto: settings.mode === "photo" && !!image.src && !photo,
    invalidLogo: settings.logoSource === "custom" && !!settings.logoSrc && !logo,
    invalidLineLogo: settings.showLine && !!settings.lineLogoSrc && !lineLogo,
  };
}

export function renderEmailMasthead(settings: EmailMasthead, image: EmailHeaderImage, frame: {
  width: number; radius: number; align: string; fontFamily: string; color: string; href?: string | null;
  box?: BlockStyle;
}, publication: EmailFooterPublication | undefined, baseUrl?: string, allowLocal?: boolean) {
  const assets = mastheadAssets(settings, image, publication, { baseUrl, allowLocal });
  const escape = escapeContent;
  const width = Math.round(frame.width);
  const alignment = frame.align === "left" || frame.align === "right" ? frame.align : "center";
  const table = 'role="presentation" cellspacing="0" cellpadding="0" border="0"';
  const { box } = frame;
  const surface = box
    ? `box-sizing:border-box;${paddingDeclaration(box)}border-style:solid;border-width:${borderWidthCss(box)};border-color:${box.borderColor};`
    : assets.plainPhoto ? "" : "padding:0 24px;";
  const borders = borderWidths(box ?? {});
  const vertical = box ? paddingPixels(box, "Top", width) + paddingPixels(box, "Bottom", width)
    + borders.borderTopWidth + borders.borderBottomWidth : 0;
  const logo = assets.logo
    ? `<img data-email-logo="header" src="${escape(assets.logo)}" alt="${escape(assets.logoName)}" height="${settings.logoSize}" style="display:inline-block;vertical-align:middle;height:${settings.logoSize}px;width:auto;max-width:100%;" />`
    : settings.logoSource === "publication" ? escape(assets.logoName) : "";
  const picture = assets.plainPhoto
    ? `<img src="${escape(assets.photo)}" alt="${escape(image.alt)}" width="${width}" style="display:block;width:100%;height:auto;${surface}border-radius:${frame.radius}px;" />`
    : logo || "&#8203;";
  const label = (logo && assets.logoName) || image.alt || frame.href;
  const linkHeight = Math.max(settings.logoSize, MASTHEAD_HEIGHT - vertical);
  const size = assets.plainPhoto ? "" : `height:${linkHeight}px;line-height:${linkHeight}px;`;
  const linked = frame.href
    ? `<a href="${escape(frame.href)}" aria-label="${escape(label)}" style="display:block;text-decoration:none;color:inherit;${size}">${picture}</a>`
    : picture;
  const hero = assets.plainPhoto ? linked
    : `<table ${table} width="100%"><tr><td data-email-masthead="${assets.usesPhoto ? "photo" : "color"}"${assets.photo ? ` background="${escape(assets.photo)}"` : ""} bgcolor="${settings.backgroundColor}" height="${MASTHEAD_HEIGHT}" align="${settings.logoAlign}" valign="middle"${!frame.href && !logo && assets.photo && image.alt ? ` role="img" aria-label="${escape(image.alt)}"` : ""} style="height:${MASTHEAD_HEIGHT}px;${surface}border-radius:${frame.radius}px;background-color:${settings.backgroundColor};${assets.backgroundImage ? `background-image:${escape(assets.backgroundImage)};background-size:cover;background-position:center;` : ""}color:${assets.ink};font-family:${frame.fontFamily};font-size:${Math.min(settings.logoSize, 36)}px;font-weight:700;line-height:1.25;">${linked}</td></tr></table>`;
  const credit = assets.lineLogo
    ? `<img data-email-logo="attribution" src="${escape(assets.lineLogo)}" alt="${escape(settings.lineLogoAlt)}" height="18" style="display:inline-block;vertical-align:middle;height:18px;width:auto;max-width:160px;" />`
    : `<strong>${EMAIL_FOOTER_BRAND}</strong>`;
  const line = settings.showLine
    ? `<p style="margin:12px 0 0;text-align:center;color:${frame.color};font-family:${frame.fontFamily};font-size:14px;line-height:1.5;">${escape(settings.words)} ${credit}</p>`
    : "";
  return {
    ...assets,
    html: `<table ${table} width="100%" align="${alignment}" style="width:100%;max-width:${width}px;"><tr><td>${hero}${line}</td></tr></table>`,
  };
}
