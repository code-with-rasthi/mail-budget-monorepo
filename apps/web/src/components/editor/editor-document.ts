import type { ComponentData, Data, PuckApi } from "@puckeditor/core";
import type { EditorBlockOption, EditorSession } from "./editor-model";
import type { MockLayer } from "./mock-data";

export function editorLayers(
  content: ComponentData[],
  blocks: EditorBlockOption[],
  slotLabel?: string,
): MockLayer[] {
  return content.map((item) => {
    const block = blocks.find((entry) => entry.type === item.type);
    const slots = block?.slots ?? [];
    return {
      id: item.props.id,
      name: item.props.name || item.type,
      kind: block?.kind ?? "section",
      slotLabel,
      ...(slots.length
        ? {
            children: slots.flatMap((slot) =>
              editorLayers(
                item.props[slot] ?? [],
                blocks,
                slot === "content" ? undefined :
                  slot === "left" ? "Left" : slot === "right" ? "Right" :
                    slot === "third" ? "Column 3" : slot === "fourth" ? "Column 4" : slot,
              ),
            ),
          }
        : {}),
    };
  });
}
export function editorSlotContent(
  data: Data,
  zone: string,
  getItemById: (id: string) => ComponentData | undefined,
): ComponentData[] {
  if (zone === "root:default-zone") return data.content;
  const separator = zone.lastIndexOf(":");
  return getItemById(zone.slice(0, separator))?.props[zone.slice(separator + 1)] ?? [];
}

export function captureEditorSession(api: PuckApi): EditorSession {
  let entries = api.history.histories.map((entry) => ({
    state: { data: entry.state.data, ui: entry.state.ui },
  }));
  let index = api.history.index;
  const current = { state: { data: api.appState.data, ui: api.appState.ui } };
  // Include a last keystroke even if Puck's debounced history record has not run yet.
  if (!entries[index] || entries[index].state.data !== api.appState.data) {
    entries = [...entries.slice(0, index + 1), current];
    index = entries.length - 1;
  } else entries[index] = current;
  return {
    data: api.appState.data,
    ui: api.appState.ui,
    history: {
      histories: entries as [typeof current, ...(typeof current)[]],
      index,
      appendData: false,
    },
  };
}
