import "server-only";
import { count, desc, eq, sql } from "drizzle-orm";
import { ads, chapterPages, chapters, tags, titles } from "@/db/schema";
import { getDb } from "@/lib/db/client";

export async function getDashboardSummary() {
  const db = getDb();
  const [titleCounts, chapterCounts, tagCounts, adCounts, recent] = await Promise.all([
    db.select({ total: count(), manga: sql<number>`count(*) filter (where ${titles.format} = 'manga')`.mapWith(Number), manhwa: sql<number>`count(*) filter (where ${titles.format} = 'manhwa')`.mapWith(Number) }).from(titles),
    db.select({ total: count(), published: sql<number>`count(*) filter (where ${chapters.publicationStatus} = 'published')`.mapWith(Number) }).from(chapters),
    db.select({ total: count() }).from(tags),
    db.select({ total: count(), active: sql<number>`count(*) filter (where ${ads.isActive})`.mapWith(Number) }).from(ads),
    db.select({ id: chapters.id, title: titles.originalTitle, chapterNumber: chapters.chapterNumber, updatedAt: chapters.updatedAt, pageCount: sql<number>`(select count(*) from ${chapterPages} where ${chapterPages.chapterId} = ${chapters.id})`.mapWith(Number) })
      .from(chapters).innerJoin(titles, eq(chapters.titleId, titles.id)).orderBy(desc(chapters.updatedAt)).limit(5)
  ]);
  return { titles: titleCounts[0], chapters: chapterCounts[0], tags: tagCounts[0].total, ads: adCounts[0], recent };
}
