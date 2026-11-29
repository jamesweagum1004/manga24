import { CopyrightRemovalForm } from "./removal-form";

export const dynamic = "force-dynamic";

export default function CopyrightRemovalPage() {
  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <p className="text-xs font-black uppercase tracking-[0.18em] text-[var(--accent)]">Content operations</p>
      <h1 className="mt-2 text-3xl font-black">Copyright URL removal</h1>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--muted)]">
        Paste Manga24 title or chapter URLs, one per line. Review the exact matches and select what to remove before confirming. Title removal also removes all chapters and their stored images.
      </p>
      <CopyrightRemovalForm />
    </main>
  );
}
