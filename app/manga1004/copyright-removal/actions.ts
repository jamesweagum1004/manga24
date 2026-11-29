"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import { z } from "zod";
import { getAdminSession } from "@/lib/admin/auth";
import { clearCatalogMemoryCache, isDatabaseConfigured } from "@/lib/data/source";
import { findCopyrightTargets, getCopyrightRemovalAssets, deleteCopyrightDbTargets } from "@/lib/db/queries/copyright-removal";
import { deleteStoredAssets } from "@/lib/media/delete";
import { getPublishedChapterUrls, getPublishedTitleUrls, submitIndexNow, uniqueUrls } from "@/lib/search-indexing";
import { locales } from "@/lib/i18n";
import type { CopyrightAuthorTarget } from "@/lib/db/queries/copyright-removal";

const maxUrlCount = 500;
const maxInputLength = 200_000;

export type CopyrightRemovalTarget = {
  key: string;
  id: string;
  titleId: string;
  kind: "title" | "chapter";
  title: string;
  slug: string;
  chapterNumber?: string;
  sourceUrls: string[];
  includedInTitleDeletion: boolean;
};

export type CopyrightRemovalPreview = {
  targets: CopyrightRemovalTarget[];
  authorGroups: Array<CopyrightAuthorTarget & { sourceUrls: string[] }>;
  invalidUrls: string[];
  unmatchedUrls: string[];
  error?: string;
};

type ParsedUrl = { raw: string; slug?: string; chapterSlug?: string; authorKey?: string };

export async function previewCopyrightUrls(rawInput: string): Promise<CopyrightRemovalPreview> {
  const session = await getAdminSession();
  if (!session) return { targets: [], authorGroups: [], invalidUrls: [], unmatchedUrls: [], error: "관리자 로그인 후 이용해 주세요." };
  if (!isDatabaseConfigured()) return { targets: [], authorGroups: [], invalidUrls: [], unmatchedUrls: [], error: "데이터베이스가 설정되어 있지 않습니다." };
  return resolvePreview(rawInput);
}

export type CopyrightRemovalResult = {
  success: boolean;
  deletedTitles: number;
  deletedChapters: number;
  error?: string;
};

export async function deleteCopyrightUrls(formData: FormData): Promise<CopyrightRemovalResult> {
  const session = await getAdminSession();
  if (!session) return { success: false, deletedTitles: 0, deletedChapters: 0, error: "관리자 로그인 후 이용해 주세요." };
  if (!isDatabaseConfigured()) return { success: false, deletedTitles: 0, deletedChapters: 0, error: "데이터베이스가 설정되어 있지 않습니다." };

  const rawInput = formData.get("urls");
  const selectedInput = formData.getAll("selectedTargets").filter((value): value is string => typeof value === "string");
  const selectedSchema = z.array(z.string().regex(/^(title|chapter):[0-9a-f-]{36}$/i)).max(maxUrlCount);
  const selectedResult = selectedSchema.safeParse([...new Set(selectedInput)]);
  if (typeof rawInput !== "string" || !selectedResult.success || selectedResult.data.length === 0) {
    return { success: false, deletedTitles: 0, deletedChapters: 0, error: "삭제할 대상을 선택하고 URL을 다시 확인해 주세요." };
  }

  const preview = await resolvePreview(rawInput);
  if (preview.error) return { success: false, deletedTitles: 0, deletedChapters: 0, error: preview.error };
  const available = new Map(preview.targets.map((target) => [target.key, target]));
  const requested = selectedResult.data.filter((key) => available.has(key));
  const titleIds = [...new Set(requested.filter((key) => key.startsWith("title:")).map((key) => key.slice(6)))];
  const titleIdSet = new Set(titleIds);
  const chapterIds = [...new Set(requested.filter((key) => key.startsWith("chapter:")).map((key) => key.slice(8)))]
    .filter((id) => !titleIdSet.has(available.get(`chapter:${id}`)?.titleId ?? ""));
  if (!titleIds.length && !chapterIds.length) {
    return { success: false, deletedTitles: 0, deletedChapters: 0, error: "선택한 대상이 더 이상 존재하지 않습니다. URL을 다시 조회해 주세요." };
  }

  const [titleUrls, chapterUrls] = await Promise.all([
    getPublishedTitleUrls(titleIds),
    getPublishedChapterUrls(chapterIds)
  ]);
  try {
    const groups = await getCopyrightRemovalAssets(titleIds, chapterIds);
    for (const group of groups) await deleteStoredAssets(group.format, group.assets);
    await deleteCopyrightDbTargets(titleIds, chapterIds);
  } catch (error) {
    console.error("Copyright URL removal failed.", {
      adminId: session.adminId,
      titleCount: titleIds.length,
      chapterCount: chapterIds.length,
      cause: error instanceof Error ? error.message : String(error)
    });
    return {
      success: false,
      deletedTitles: 0,
      deletedChapters: 0,
      error: error instanceof Error ? `삭제 중 오류가 발생했습니다: ${error.message.slice(0, 240)}` : "삭제 중 오류가 발생했습니다. 서버 로그를 확인해 주세요."
    };
  }

  revalidatePath("/sitemap.xml");
  revalidateTag("public-catalog");
  clearCatalogMemoryCache();
  await submitIndexNow(uniqueUrls([...titleUrls, ...chapterUrls]));
  console.info("Copyright URL removal completed.", {
    adminId: session.adminId,
    deletedTitles: titleIds.length,
    deletedChapters: chapterIds.length
  });
  return { success: true, deletedTitles: titleIds.length, deletedChapters: chapterIds.length };
}

async function resolvePreview(rawInput: string): Promise<CopyrightRemovalPreview> {
  if (rawInput.length > maxInputLength) return { targets: [], authorGroups: [], invalidUrls: [], unmatchedUrls: [], error: "입력은 200KB 이하로 제한됩니다." };
  const rawLines = rawInput.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  if (!rawLines.length) return { targets: [], authorGroups: [], invalidUrls: [], unmatchedUrls: [], error: "삭제할 URL을 한 줄에 하나씩 입력해 주세요." };
  if (rawLines.length > maxUrlCount) return { targets: [], authorGroups: [], invalidUrls: [], unmatchedUrls: [], error: `한 번에 최대 ${maxUrlCount}개 URL까지 처리할 수 있습니다.` };

  const parsed: ParsedUrl[] = [];
  const invalidUrls: string[] = [];
  const seen = new Set<string>();
  for (const sourceLine of rawLines) {
    const raw = sourceLine.replace(/^['"]|['"]$/gu, "").replace(/,$/u, "").trim();
    if (seen.has(raw)) continue;
    seen.add(raw);
    const match = parseMangaUrl(raw);
    if (match) parsed.push(match);
    else invalidUrls.push(raw);
  }
  if (!parsed.length) return { targets: [], authorGroups: [], invalidUrls, unmatchedUrls: [], error: "지원되는 Manga24 작가·작품·챕터 URL을 찾지 못했습니다." };

  const found = await findCopyrightTargets(
    parsed.flatMap((item) => item.slug ? [item.slug] : []),
    parsed.filter((item): item is ParsedUrl & { slug: string; chapterSlug: string } => Boolean(item.slug && item.chapterSlug)).map((item) => ({ titleSlug: item.slug, chapterSlug: item.chapterSlug })),
    parsed.flatMap((item) => item.authorKey ? [item.authorKey] : [])
  );
  const titleBySlug = new Map(found.titles.map((title) => [title.slug, title]));
  const chapterByPath = new Map(found.chapters.map((chapter) => [`${chapter.titleSlug}/${chapter.chapterSlug}`, chapter]));
  const targetsByKey = new Map<string, CopyrightRemovalTarget>();
  const authorGroupsByKey = new Map<string, CopyrightAuthorTarget & { sourceUrls: string[] }>();
  const unmatchedUrls: string[] = [];

  for (const item of parsed) {
    if (item.authorKey) {
      const author = found.authors.find((candidate) => candidate.key === item.authorKey);
      if (!author) {
        unmatchedUrls.push(item.raw);
        continue;
      }
      const existingGroup = authorGroupsByKey.get(author.key);
      if (existingGroup) {
        if (!existingGroup.sourceUrls.includes(item.raw)) existingGroup.sourceUrls.push(item.raw);
      } else {
        authorGroupsByKey.set(author.key, { ...author, sourceUrls: [item.raw] });
      }
      for (const title of author.titles) addTitleTarget(targetsByKey, title, item.raw);
      continue;
    }
    if (!item.slug) {
      unmatchedUrls.push(item.raw);
      continue;
    }
    const title = titleBySlug.get(item.slug);
    if (!title) {
      unmatchedUrls.push(item.raw);
      continue;
    }
    if (item.chapterSlug) {
      const chapter = chapterByPath.get(`${item.slug}/${item.chapterSlug}`);
      if (!chapter) {
        unmatchedUrls.push(item.raw);
        continue;
      }
      const key = `chapter:${chapter.id}`;
      const existing = targetsByKey.get(key);
      if (existing) existing.sourceUrls.push(item.raw);
      else targetsByKey.set(key, {
        key,
        id: chapter.id,
        titleId: chapter.titleId,
        kind: "chapter",
        title: chapter.title,
        slug: `${chapter.titleSlug}/chapter/${chapter.chapterSlug}`,
        chapterNumber: chapter.chapterNumber,
        sourceUrls: [item.raw],
        includedInTitleDeletion: false
      });
    } else {
      const key = `title:${title.id}`;
      const existing = targetsByKey.get(key);
      if (existing) existing.sourceUrls.push(item.raw);
      else targetsByKey.set(key, {
        key,
        id: title.id,
        titleId: title.id,
        kind: "title",
        title: title.title,
        slug: title.slug,
        sourceUrls: [item.raw],
        includedInTitleDeletion: false
      });
    }
  }

  const selectedTitleIds = new Set([...targetsByKey.values()].filter((target) => target.kind === "title").map((target) => target.id));
  for (const target of targetsByKey.values()) {
    if (target.kind === "chapter" && selectedTitleIds.has(target.titleId)) target.includedInTitleDeletion = true;
  }
  return { targets: [...targetsByKey.values()], authorGroups: [...authorGroupsByKey.values()], invalidUrls, unmatchedUrls };
}

function addTitleTarget(targetsByKey: Map<string, CopyrightRemovalTarget>, title: { id: string; slug: string; title: string }, sourceUrl: string) {
  const key = `title:${title.id}`;
  const existing = targetsByKey.get(key);
  if (existing) {
    if (!existing.sourceUrls.includes(sourceUrl)) existing.sourceUrls.push(sourceUrl);
  } else {
    targetsByKey.set(key, {
      key,
      id: title.id,
      titleId: title.id,
      kind: "title",
      title: title.title,
      slug: title.slug,
      sourceUrls: [sourceUrl],
      includedInTitleDeletion: false
    });
  }
}

function parseMangaUrl(value: string): ParsedUrl | null {
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || !["manga24.net", "www.manga24.net"].includes(url.hostname.toLowerCase())) return null;
    const segments = url.pathname.split("/").filter(Boolean).map((segment) => decodeURIComponent(segment));
    if (segments.length && locales.includes(segments[0] as typeof locales[number])) segments.shift();
    if (segments[0] === "authors" && segments.length === 2 && /^[\p{Letter}\p{Number}-]{1,100}$/u.test(segments[1])) {
      return { raw: value, authorKey: segments[1] };
    }
    if (segments[0] !== "manga" || segments.length < 2) return null;
    const slug = segments[1];
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug)) return null;
    if (segments.length === 2) return { raw: value, slug };
    if (segments.length === 4 && segments[2] === "chapter" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(segments[3])) {
      return { raw: value, slug, chapterSlug: segments[3] };
    }
    return null;
  } catch {
    return null;
  }
}
