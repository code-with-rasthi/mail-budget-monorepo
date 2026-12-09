import { Editor } from "./editor";
import { Suspense } from "react";
import { EditorLoading } from "@/components/editor/editor-loading";

export const metadata = { title: "Editor · Budgetly" };

export default function EditorPage() {
  return (
    <Suspense fallback={<EditorLoading />}>
      <Editor />
    </Suspense>
  );
}
