"use client";

import { Render } from "@puckeditor/core";
import { config } from "@/puck/config";
import { useStoredData } from "@/puck/storage";

export function Preview() {
  const data = useStoredData();
  if (!data) return null;
  if (!data.content.length) {
    return <p className="p-8">Nothing published yet. Open /editor and click Publish.</p>;
  }
  return <Render config={config} data={data} />;
}
