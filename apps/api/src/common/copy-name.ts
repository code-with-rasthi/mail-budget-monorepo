/** "Copy of X", then "Copy of X (2)": the first one not in `copies`, at most 120 characters. */
export function copyName(name: string, copies: { name: string }[]) {
  const taken = new Set(copies.map((copy) => copy.name.toLowerCase()));
  const base = 'Copy of ' + name;
  for (let index = 1; ; index++) {
    const suffix = index === 1 ? '' : ' (' + index + ')';
    // Keep room for the suffix without splitting a surrogate pair.
    const candidate =
      base
        .slice(0, 120 - suffix.length)
        .replace(/[\uD800-\uDBFF]$/, '')
        .trimEnd() + suffix;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}
