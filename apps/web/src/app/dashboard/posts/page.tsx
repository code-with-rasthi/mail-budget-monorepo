import { PostsScreen } from "@/components/dashboard/posts";
// Waits for the signed-in account (see dashboard/account.tsx), so it cannot render instantly.
export const instant = false;
export const metadata = { title: "Posts" };
export default function Page() {
  return <PostsScreen />;
}
