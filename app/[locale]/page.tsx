import type { Metadata } from "next";
import { ContinueReading } from "@/components/continue-reading";
import { DesktopEditorialHero } from "@/components/desktop-editorial-hero";
import { AdStrip } from "@/components/ad-unit";
import { MangaRail } from "@/components/manga-rail";
import { PopularTagList } from "@/components/popular-tag-list";
import { SiteShell } from "@/components/site-shell";
import { getCatalogTitles, getLatestCatalogTitles, getPopularCatalogTitles, getRecentPopularCatalogTitles, getTodayPopularCatalogTitles } from "@/lib/data/source";
import { buildMetadata } from "@/lib/metadata";
import type { DemoTitle } from "@/lib/demo-data";
import { toRailTitle } from "@/lib/rail-title";
import { getLocaleOrDefault } from "@/lib/i18n";
import { listActiveAds } from "@/lib/db/queries/ads";
import { getSiteSettings } from "@/lib/db/queries/settings";
import { homeSectionHref, localizedHomeSection, type HomeSection } from "@/lib/home-sections";
import { optimizedImageUrl, responsiveImageSrcSet } from "@/lib/media/thumbnail-url";
import { headers } from "next/headers";
import { getCountryCode } from "@/lib/analytics/country";

type PageProps = {
  params: Promise<{ locale: string }>;
};

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = getLocaleOrDefault(rawLocale);
  const settings = await getSiteSettings();
  const seo = settings.seoLocales[locale];
  return buildMetadata({
    locale,
    path: "",
    title: seo.title,
    description: seo.description,
    keywords: seo.keywords.split(",").map((keyword) => keyword.trim()).filter(Boolean)
  });
}

export default async function HomePage({ params }: PageProps) {
  const { locale: rawLocale } = await params;
  const locale = getLocaleOrDefault(rawLocale);
  const country = getCountryCode(await headers());
  const [catalog, latest, popular, weekly, todayPopular, contentAds, settings] = await Promise.all([
    getCatalogTitles(locale),
    getLatestCatalogTitles(locale),
    getPopularCatalogTitles(locale),
    getRecentPopularCatalogTitles(locale, 24 * 7),
    getTodayPopularCatalogTitles(locale),
    listActiveAds("content", locale, country),
    getSiteSettings()
  ]);
  const mangaPopular = popular.filter((title) => title.format !== "manhwa");
  const mangaLatest = latest.filter((title) => title.format !== "manhwa");
  const weeklyManga = weekly.filter((title) => title.format !== "manhwa");
  const featured = mangaLatest[0] ?? catalog.find((title) => title.format !== "manhwa") ?? catalog[0];
  const weeklyRanking = uniqueTitles([...weeklyManga, ...mangaPopular]).filter((title) => title.slug !== featured?.slug);
  const featuredImageOrigin = imageOrigin(featured?.cover.src);
  const desktopFeaturedImage = featured ? optimizedImageUrl(featured.cover.src, 920) : null;
  const popularityHours = [...new Set(settings.homeSections.flatMap((section) => {
    if (section.source === "live") return [0.25];
    if (section.source !== "popular_period") return [];
    return [section.popularityPeriod === "daily" ? 24 : section.popularityPeriod === "custom" ? section.customHours : 1];
  }))];
  const timeRankings = new Map(await Promise.all(popularityHours.map(async (hours) => [hours, (await getRecentPopularCatalogTitles(locale, hours)).filter((title) => title.format !== "manhwa")] as const)));
  const homeSectionData = { catalog, mangaPopular, mangaLatest, timeRankings, todayRanking: todayPopular.filter((title) => title.format !== "manhwa") };
  const alreadyDisplayed = new Set(settings.homeSections
    .filter((section) => section.enabled && section.source !== "rediscovery" && (section.source !== "manhwa" || settings.homeManhwaEnabled))
    .flatMap((section) => buildHomeSection(section, homeSectionData, locale).items.map((title) => title.slug)));
  const railSections = settings.homeSections
    .filter((section) => section.enabled && (section.source !== "manhwa" || settings.homeManhwaEnabled))
    .map((section) => buildHomeSection(section, homeSectionData, locale, alreadyDisplayed))
    .filter((section) => section.items.length > 0);
  const mobileLcpCandidates = [...new Set(railSections.slice(0, 2)
    .map((section) => section.items[2]?.cover.src)
    .filter((src): src is string => Boolean(src)))];

  return (
    <>
      {featuredImageOrigin ? <link rel="preconnect" href={featuredImageOrigin} crossOrigin="anonymous" /> : null}
      {desktopFeaturedImage && featured ? <link rel="preload" as="image" href={desktopFeaturedImage} imageSrcSet={responsiveImageSrcSet(featured.cover.src, [640, 920, 1280])} imageSizes="(min-width: 1280px) 920px, 65vw" media="(min-width: 1024px)" fetchPriority="high" /> : null}
      {mobileLcpCandidates.map((src) => <link key={src} rel="preload" as="image" href={optimizedImageUrl(src, 160)} media="(max-width: 767px)" fetchPriority="high" />)}
      <SiteShell locale={locale}>
        <main className="mx-auto max-w-[1480px] space-y-2 px-0 pb-3 pt-0 sm:px-3 sm:pt-3 md:space-y-4 md:px-5 lg:space-y-5 lg:px-6 lg:py-6">
          <ContinueReading locale={locale} />
          {featured ? <DesktopEditorialHero featured={featured} ranking={weeklyRanking} locale={locale} showViewCounts={settings.viewCountsEnabled} /> : null}
          {railSections.map((section, index) => (
            <div key={section.title} className="contents">
              <MangaRail
                title={section.title}
                subtitle={section.subtitle}
                href={section.href}
                items={section.items.map(toRailTitle)}
                ranked={section.ranked}
                cardVariant={section.cardVariant}
                locale={locale}
                priorityIndex={index < 2 ? 2 : -1}
                eagerCount={index < 2 ? 4 : 0}
              />
              <AdStrip ads={contentAds.filter((ad) => ad.insertAfter === index + 1)} label={`Advertisements after ${section.title}`} pwaAdsEnabled={settings.pwaAdsEnabled} />
            </div>
          ))}
          <PopularTagList locale={locale} />
        </main>
      </SiteShell>
    </>
  );
}

function imageOrigin(value: string | undefined) {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function buildHomeSection(section: HomeSection, data: { catalog: DemoTitle[]; mangaPopular: DemoTitle[]; mangaLatest: DemoTitle[]; timeRankings: Map<number, DemoTitle[]>; todayRanking: DemoTitle[] }, locale: Parameters<typeof homeSectionHref>[0], excludedSlugs = new Set<string>()) {
  const labels = localizedHomeSection(section, locale);
  let items: DemoTitle[];
  if (section.source === "popular") items = data.mangaPopular;
  else if (section.source === "live") items = data.timeRankings.get(0.25) ?? data.mangaPopular;
  else if (section.source === "random") items = shuffle(data.catalog.filter((title) => title.format !== "manhwa"));
  else if (section.source === "popular_period") {
    if (section.popularityPeriod === "daily") items = data.todayRanking;
    else {
      const hours = section.popularityPeriod === "custom" ? section.customHours : 1;
      items = data.timeRankings.get(hours) ?? data.mangaPopular;
    }
  }
  else if (section.source === "adult") items = data.mangaPopular.filter((title) => title.contentRating !== "Safe");
  else if (section.source === "tag") items = data.mangaLatest.filter((title) => title.tags.includes(section.tag));
  else if (section.source === "manhwa") items = data.catalog.filter((title) => title.format === "manhwa");
  else if (section.source === "rediscovery") {
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const refreshHours = section.popularityPeriod === "daily" ? 24 : section.popularityPeriod === "custom" ? section.customHours : 1;
    const rotationBucket = Math.floor(Date.now() / (refreshHours * 60 * 60 * 1000));
    items = data.catalog
      .filter((title) => title.chapters.length > 0 && !excludedSlugs.has(title.slug) && Date.parse(`${title.publishedAt}T00:00:00Z`) < cutoff)
      // Keep low-view titles favored, but rotate within view tiers so the rail
      // does not pin the same set when the admin chooses an hourly cadence.
      .sort((left, right) => viewTier(left.viewCount) - viewTier(right.viewCount) || rotationRank(left.slug, locale, rotationBucket) - rotationRank(right.slug, locale, rotationBucket));
  }
  else items = data.mangaLatest;
  return {
    title: labels.title,
    subtitle: labels.subtitle,
    href: homeSectionHref(locale, section),
    items: items.slice(0, section.itemCount),
    ranked: section.source === "popular" || section.source === "live" || section.source === "popular_period" || section.source === "adult",
    cardVariant: section.source === "latest" ? "updates" as const : undefined
  };
}

function viewTier(viewCount: number) {
  return Math.floor(Math.log2(Math.max(0, viewCount) + 1));
}

function rotationRank(slug: string, locale: Parameters<typeof homeSectionHref>[0], bucket: number) {
  let hash = 2166136261;
  for (const char of `${bucket}:${locale}:${slug}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

function shuffle<T>(values: T[]) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

function uniqueTitles(values: DemoTitle[]) {
  const seen = new Set<string>();
  return values.filter((title) => {
    if (seen.has(title.slug)) return false;
    seen.add(title.slug);
    return true;
  });
}
