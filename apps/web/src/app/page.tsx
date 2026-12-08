import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-16">
      <h1 className="text-3xl font-semibold">Budgetly</h1>
      <Link className="underline" href="/editor">
        Open the editor interface
      </Link>
      <Link className="underline" href="/preview">
        View the original Puck preview
      </Link>
    </main>
  );
}
