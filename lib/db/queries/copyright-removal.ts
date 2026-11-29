import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { assets, chapterPages, chapters, titles } from "@/db/schema";
import { getDb } from "@/lib/db/client";
import type { StoredAsset } from "@/lib/db/queries/media";
import { authorPathKey } from "@/lib/authors";

export type CopyrightTitleTarget = {
  id: string;
  slug: string;
  title: string;
  format: "manga" | "manhwa";
};

export type CopyrightChapterTarget = {
  id: string;
  titleId: string;
  titleSlug: string;
  chapterSlug: string;
  title: string;
  chapterNumber: string;
  format: "manga" | "manhwa";
};

export type CopyrightAuthorTarget = {
  key: string;
  author: string;
  titles: CopyrightTitleTarget[];
};

export async function findCopyrightTargets(
  slugs: string[],
  chapterRequests: Array<{ titleSlug: string; chapterSlug: string }>,
  authorKeys: string[]
) {
  const uniqueSlugs = [...new Set(slugs)];
  const uniqueAuthorKeys = [...new Set(authorKeys)];
  if (!uniqueSlugs.length && !uniqueAuthorKeys.length) return { titles: [] as CopyrightTitleTarget[], chapters: [] as CopyrightChapterTarget[], authors: [] as CopyrightAuthorTarget[] };

  const titleRows = uniqueSlugs.length ? await getDb().select({
    id: titles.id,
    slug: titles.slug,
    title: titles.originalTitle,
    format: titles.format
  }).from(titles).where(inArray(titles.slug, uniqueSlugs)) : [];

  const authorRows = uniqueAuthorKeys.length
    ? await getDb().selectDistinct({ author: titles.authorName }).from(titles)
    : [];
  const authorNames = authorRows.map((row) => row.author).filter((author) => uniqueAuthorKeys.includes(authorPathKey(author)));
  const authorTitles = authorNames.length
    ? await getDb().select({ id: titles.id, slug: titles.slug, title: titles.originalTitle, format: titles.format, author: titles.authorName })
      .from(titles).where(inArray(titles.authorName, authorNames))
    : [];
  const authorsByKey = new Map<string, CopyrightAuthorTarget>();
  for (const row of authorTitles) {
    const key = authorPathKey(row.author);
    const group = authorsByKey.get(key) ?? { key, author: row.author, titles: [] };
    group.titles.push({ id: row.id, slug: row.slug, title: row.title, format: row.format });
    authorsByKey.set(key, group);
  }

  const titleIdBySlug = new Map(titleRows.map((row) => [row.slug, row.id]));
  const relevantTitleIds = [...new Set(chapterRequests.map((request) => titleIdBySlug.get(request.titleSlug)).filter((id): id is string => Boolean(id)))];
  const chapterSlugs = [...new Set(chapterRequests.map((request) => request.chapterSlug))];
  const chapterRows = relevantTitleIds.length && chapterSlugs.length
    ? await getDb().select({
      id: chapters.id,
      titleId: chapters.titleId,
      chapterSlug: chapters.slug,
      chapterNumber: chapters.chapterNumber,
      titleSlug: titles.slug,
      title: titles.originalTitle,
      format: titles.format
    }).from(chapters).innerJoin(titles, eq(chapters.titleId, titles.id)).where(and(
      inArray(chapters.titleId, relevantTitleIds),
      inArray(chapters.slug, chapterSlugs)
    ))
    : [];

  const wantedPairs = new Set(chapterRequests.map((request) => `${request.titleSlug}/${request.chapterSlug}`));
  return {
    titles: titleRows,
    chapters: chapterRows.filter((row) => wantedPairs.has(`${row.titleSlug}/${row.chapterSlug}`)).map((row) => ({ ...row, chapterNumber: String(row.chapterNumber) })),
    authors: [...authorsByKey.values()]
  };
}

export async function getCopyrightRemovalAssets(titleIds: string[], chapterIds: string[]) {
  const uniqueTitleIds = [...new Set(titleIds)];
  const uniqueChapterIds = [...new Set(chapterIds)];
  const titleAssets = uniqueTitleIds.length
    ? await getDb().select({ format: titles.format, provider: assets.provider, bucket: assets.bucket, objectKey: assets.objectKey })
      .from(titles).innerJoin(assets, eq(titles.coverAssetId, assets.id)).where(inArray(titles.id, uniqueTitleIds))
    : [];
  const titlePages = uniqueTitleIds.length
    ? await getDb().select({ format: titles.format, provider: assets.provider, bucket: assets.bucket, objectKey: assets.objectKey })
      .from(chapters).innerJoin(titles, eq(chapters.titleId, titles.id)).innerJoin(chapterPages, eq(chapterPages.chapterId, chapters.id)).innerJoin(assets, eq(chapterPages.assetId, assets.id)).where(inArray(titles.id, uniqueTitleIds))
    : [];
  const chapterPagesForTargets = uniqueChapterIds.length
    ? await getDb().select({ format: titles.format, provider: assets.provider, bucket: assets.bucket, objectKey: assets.objectKey })
      .from(chapters).innerJoin(titles, eq(chapters.titleId, titles.id)).innerJoin(chapterPages, eq(chapterPages.chapterId, chapters.id)).innerJoin(assets, eq(chapterPages.assetId, assets.id)).where(inArray(chapters.id, uniqueChapterIds))
    : [];

  const grouped = new Map<string, { format: "manga" | "manhwa"; assets: StoredAsset[] }>();
  for (const row of [...titleAssets, ...titlePages, ...chapterPagesForTargets]) {
    const group = grouped.get(row.format) ?? { format: row.format, assets: [] };
    group.assets.push({ provider: row.provider, bucket: row.bucket, objectKey: row.objectKey });
    grouped.set(row.format, group);
  }
  return [...grouped.values()].map((group) => ({ ...group, assets: [...new Map(group.assets.map((asset) => [`${asset.provider}:${asset.bucket ?? ""}:${asset.objectKey}`, asset])).values()] }));
}

export async function validateCopyrightRemovalSelection(titleIds: string[], chapterIds: string[]) {
  const uniqueTitleIds = [...new Set(titleIds)];
  const uniqueChapterIds = [...new Set(chapterIds)];
  const [titleRows, chapterRows] = await Promise.all([
    uniqueTitleIds.length ? getDb().select({ id: titles.id }).from(titles).where(inArray(titles.id, uniqueTitleIds)) : [],
    uniqueChapterIds.length ? getDb().select({ id: chapters.id, titleId: chapters.titleId }).from(chapters).where(inArray(chapters.id, uniqueChapterIds)) : []
  ]);
  return { titleIds: titleRows.map((row) => row.id), chapters: chapterRows };
}

export async function deleteCopyrightDbTargets(titleIds: string[], chapterIds: string[]) {
  const uniqueTitleIds = [...new Set(titleIds)];
  const uniqueChapterIds = [...new Set(chapterIds)];
  if (!uniqueTitleIds.length && !uniqueChapterIds.length) return;

  await getDb().transaction(async (tx) => {
    const titlePageAssets = uniqueTitleIds.length
      ? await tx.select({ id: chapterPages.assetId }).from(chapters).innerJoin(chapterPages, eq(chapterPages.chapterId, chapters.id)).where(inArray(chapters.titleId, uniqueTitleIds))
      : [];
    const coverAssets = uniqueTitleIds.length
      ? await tx.select({ id: titles.coverAssetId }).from(titles).where(inArray(titles.id, uniqueTitleIds))
      : [];
    const chapterPageAssets = uniqueChapterIds.length
      ? await tx.select({ id: chapterPages.assetId }).from(chapterPages).where(inArray(chapterPages.chapterId, uniqueChapterIds))
      : [];
    const assetIds = [...new Set([...titlePageAssets, ...coverAssets, ...chapterPageAssets].map((row) => row.id).filter((id): id is string => Boolean(id)))];

    if (uniqueTitleIds.length) await tx.delete(titles).where(inArray(titles.id, uniqueTitleIds));
    const remainingChapterIds = uniqueChapterIds;
    if (remainingChapterIds.length) await tx.delete(chapters).where(inArray(chapters.id, remainingChapterIds));
    if (assetIds.length) await tx.delete(assets).where(inArray(assets.id, assetIds));
  });
}
