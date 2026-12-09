export function articleShareLinks(path: string, origin: string, title: string) {
  try {
    const url = new URL(path, origin);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return [];
    const encoded = encodeURIComponent(url.href);
    return [
      {
        label: "X",
        href: `https://twitter.com/intent/tweet?url=${encoded}&text=${encodeURIComponent(title)}`,
      },
      {
        label: "LinkedIn",
        href: `https://www.linkedin.com/sharing/share-offsite/?url=${encoded}`,
      },
      {
        label: "Facebook",
        href: `https://www.facebook.com/sharer/sharer.php?u=${encoded}`,
      },
    ];
  } catch {
    return [];
  }
}
