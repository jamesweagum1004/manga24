import type { DemoTitle, DemoChapter, DemoAsset } from "@/lib/demo-data";

export type RailTitle = Pick<DemoTitle, "slug" | "titles"> & {
  cover: Pick<DemoAsset, "src" | "alt">;
  chapters: Array<Pick<DemoChapter, "titles">>;
};

// Keep the client payload limited to the fields rendered by a rail card.
export function toRailTitle(title: DemoTitle): RailTitle {
  const latest = title.chapters.at(-1);
  return {
    slug: title.slug,
    titles: title.titles,
    cover: { src: title.cover.src, alt: title.cover.alt },
    chapters: latest ? [{ titles: latest.titles }] : []
  };
}
