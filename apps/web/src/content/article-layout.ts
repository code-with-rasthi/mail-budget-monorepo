import type { Data } from "@puckeditor/core";

function comparable(data: Data) {
  const copy = structuredClone(data);
  const rootProps = copy.root.props as Record<string, unknown> | undefined;
  if (rootProps) {
    if (rootProps.id === "root") delete rootProps.id;
    if (rootProps.partOnly === false) delete rootProps.partOnly;
  }
  if (copy.zones && Object.values(copy.zones).every((items) => items.length === 0))
    delete copy.zones;
  const stripEmptyReadOnly = (item: { readOnly?: object }) => {
    if (item.readOnly && !Object.keys(item.readOnly).length) delete item.readOnly;
  };
  const visit = (items: Data["content"]) =>
    items.forEach((item) => {
      stripEmptyReadOnly(item);
      if (Array.isArray(item.props.content)) visit(item.props.content);
    });
  stripEmptyReadOnly(copy.root);
  visit(copy.content);
  // Object key order isn't a layout change; all authored values are retained.
  const sort = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(sort)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, item]) => [key, sort(item)]),
          )
        : value;
  return JSON.stringify(sort(copy));
}
export function upgradeArticleLayout(current: Data | undefined, previous: Data, next: Data): Data {
  if (!current || comparable(current) === comparable(previous)) return structuredClone(next);
  return current;
}
