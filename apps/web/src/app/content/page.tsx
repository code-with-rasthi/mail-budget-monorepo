import { Suspense } from "react";
import { ContentEditor } from "@/content/editor";
export const metadata = {
  title: "Write articles · Budgetly",
  robots: { index: false, follow: false },
};
export default function ContentPage() {
  return (
    <Suspense fallback={<p>Loading content editor…</p>}>
      <ContentEditor />
    </Suspense>
  );
}
