"use client";

import { createUsePuck, useGetPuck } from "@puckeditor/core";
import type { WebsiteProps } from "@/puck/website/model";
import { LinkPicker } from "./link-picker";

const useMenuPuck = createUsePuck();

export function MenuDestinationField({
  name,
  value,
  onChange,
  readOnly,
}: {
  name: string;
  value: string;
  onChange: (href: string) => void;
  readOnly?: boolean;
}) {
  const getPuck = useGetPuck();
  const item = useMenuPuck((state) => state.selectedItem);
  const index = Number(name.match(/items\[(\d+)\]\.href$/)?.[1]);
  const entries =
    item?.type === "Menu" ? (item.props.items as WebsiteProps["Menu"]["items"]) : undefined;
  const entry = entries?.[index];
  return (
    <LinkPicker
      label="Goes to"
      value={entry ?? { href: value }}
      disabled={readOnly}
      keepPageId={!!entry}
      allowSignInModal
      onSave={({ href, pageId }) => {
        if (!item || !entry) return onChange(href);
        const api = getPuck();
        const current = api.getItemById(item.props.id);
        const selector = api.getSelectorForId(item.props.id);
        if (!selector || current?.type !== "Menu" || !api.getPermissions({ item: current }).edit)
          return;
        const items = (current.props.items as WebsiteProps["Menu"]["items"]).map(
          (link, position) => (position === index ? { ...link, href, pageId } : link),
        );
        api.dispatch({
          type: "replace",
          destinationZone: selector.zone,
          destinationIndex: selector.index,
          data: { ...current, props: { ...current.props, items } },
        });
      }}
    />
  );
}
