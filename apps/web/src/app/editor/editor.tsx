"use client";

import { Puck } from "@puckeditor/core";
import "@puckeditor/core/puck.css";
import { config } from "@/puck/config";
import { saveData, useStoredData } from "@/puck/storage";

export function Editor() {
  const data = useStoredData();
  if (!data) return null;
  return <Puck config={config} data={data} onPublish={saveData} />;
}
