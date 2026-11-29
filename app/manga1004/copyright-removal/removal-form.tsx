"use client";

import { useState, useTransition } from "react";
import { deleteCopyrightUrls, previewCopyrightUrls, type CopyrightRemovalPreview, type CopyrightRemovalResult } from "./actions";

const deleteBatchSize = 5;

type DeletionRun = {
  batches: string[][];
  nextBatch: number;
  totalBatches: number;
  deletedTitles: number;
  deletedChapters: number;
};

export function CopyrightRemovalForm() {
  const [input, setInput] = useState("");
  const [preview, setPreview] = useState<CopyrightRemovalPreview | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [result, setResult] = useState<CopyrightRemovalResult | null>(null);
  const [deleteProgress, setDeleteProgress] = useState<{ complete: number; total: number } | null>(null);
  const [resumeRun, setResumeRun] = useState<DeletionRun | null>(null);
  const [isPreviewing, startPreview] = useTransition();
  const [isDeleting, startDelete] = useTransition();
  const selectable = preview?.targets ?? [];
  const effectiveSelectable = selectable.filter((target) => !isCoveredBySelectedTitle(target, selected));
  const selectedTargets = selectable.filter((target) => selected[target.key] && !isCoveredBySelectedTitle(target, selected));

  function runPreview() {
    setResult(null);
    setDeleteProgress(null);
    setResumeRun(null);
    startPreview(async () => {
      const next = await previewCopyrightUrls(input);
      setPreview(next);
      setSelected(Object.fromEntries(next.targets.filter((target) => !target.includedInTitleDeletion).map((target) => [target.key, true])));
    });
  }

  function runDelete() {
    if (!preview || selectedTargets.length === 0) return;
    const titleCount = selectedTargets.filter((target) => target.kind === "title").length;
    const chapterCount = selectedTargets.filter((target) => target.kind === "chapter").length;
    const details = [titleCount ? `${titleCount}개 작품(모든 챕터 포함)` : "", chapterCount ? `${chapterCount}개 챕터` : ""].filter(Boolean).join(" 및 ");
    if (!window.confirm(`${details}을(를) 영구 삭제합니다. 저장된 커버와 페이지 이미지도 삭제됩니다. 계속하시겠습니까?`)) return;

    const keys = selectedTargets.map((target) => target.key);
    const batches: string[][] = [];
    for (let offset = 0; offset < keys.length; offset += deleteBatchSize) batches.push(keys.slice(offset, offset + deleteBatchSize));
    processDeletion({ batches, nextBatch: 0, totalBatches: batches.length, deletedTitles: 0, deletedChapters: 0 });
  }

  function processDeletion(run: DeletionRun) {
    setResumeRun(run);
    setDeleteProgress({ complete: run.nextBatch, total: run.totalBatches });
    startDelete(async () => {
      let current = run;
      for (let index = run.nextBatch; index < run.totalBatches; index += 1) {
        const batch = run.batches[index];
        const formData = new FormData();
        for (const key of batch) formData.append("selectedTargets", key);
        try {
          const next = await deleteCopyrightUrls(formData);
          if (!next.success) throw new Error(next.error ?? "삭제 처리에 실패했습니다.");
          current = {
            ...current,
            nextBatch: index + 1,
            deletedTitles: current.deletedTitles + next.deletedTitles,
            deletedChapters: current.deletedChapters + next.deletedChapters
          };
          setResumeRun(current);
          setDeleteProgress({ complete: current.nextBatch, total: current.totalBatches });
        } catch (error) {
          const message = error instanceof Error ? error.message : "서버 응답이 끊겼습니다.";
          setResumeRun(current);
          setResult({
            success: false,
            deletedTitles: current.deletedTitles,
            deletedChapters: current.deletedChapters,
            error: `${index + 1}번째 묶음에서 멈췄습니다: ${message} 남은 묶음을 이어서 실행하거나, URL을 다시 조회해 상태를 확인해 주세요.`
          });
          setDeleteProgress({ complete: current.nextBatch, total: current.totalBatches });
          return;
        }
      }
      setResult({ success: true, deletedTitles: current.deletedTitles, deletedChapters: current.deletedChapters });
      setResumeRun(null);
      setPreview(null);
      setSelected({});
      setDeleteProgress(null);
    });
  }

  return (
    <section className="mt-6 grid gap-5">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <label htmlFor="copyright-urls" className="block text-sm font-black">URLs from Google Search Console</label>
        <p className="mt-1 text-xs leading-5 text-[var(--muted)]">최대 500개까지 입력할 수 있습니다. 검색 결과 URL을 한 줄에 하나씩 붙여넣어 주세요. manga24.net 또는 www.manga24.net의 작품·챕터 주소만 허용됩니다.</p>
        <textarea
          id="copyright-urls"
          value={input}
          onChange={(event) => { setInput(event.target.value); setPreview(null); setResult(null); setResumeRun(null); }}
          rows={10}
          maxLength={200_000}
          placeholder={'https://manga24.net/en/manga/example-title\nhttps://manga24.net/en/manga/example-title/chapter/chapter-1'}
          className="mt-4 w-full rounded-xl border border-[var(--border)] bg-[var(--background)] p-3 font-mono text-xs leading-5"
        />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-[var(--muted)]">{input.split(/\r?\n/u).filter((line) => line.trim()).length}줄 입력됨</p>
          <button type="button" disabled={isPreviewing || !input.trim()} onClick={runPreview} className="rounded-xl bg-[var(--foreground)] px-5 py-3 text-sm font-black text-[var(--background)] disabled:opacity-50">
            {isPreviewing ? "URL 확인 중…" : "URL 확인 및 삭제 대상 미리보기"}
          </button>
        </div>
      </div>

      {preview ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-black">삭제 대상 검토</h2>
              <p className="mt-1 text-sm text-[var(--muted)]">작품 {preview.targets.filter((target) => target.kind === "title").length}개 · 선택된 작품에 포함되지 않은 챕터 {effectiveSelectable.filter((target) => target.kind === "chapter").length}개 · 선택 {selectedTargets.length}개</p>
            </div>
              {selectable.length ? <button type="button" onClick={() => setSelected(Object.fromEntries(selectable.map((target) => [target.key, selectedTargets.length !== effectiveSelectable.length])))} className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-bold">
              {selectedTargets.length === effectiveSelectable.length ? "선택 해제" : "모두 선택"}
            </button> : null}
          </div>

          {preview.error ? <p className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-bold text-red-800">{preview.error}</p> : null}
          {preview.authorGroups.length ? <section className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-4">
            <h3 className="font-black text-blue-950">작가 URL에서 찾은 작품</h3>
            <p className="mt-1 text-xs leading-5 text-blue-900">작가 페이지 자체는 별도 작품 데이터가 아닙니다. 아래 작가 URL에 연결된 작품을 확인하고, 필요한 작품을 선택해 삭제해 주세요.</p>
            <div className="mt-3 grid gap-3">
              {preview.authorGroups.map((group) => {
                const allSelected = group.titles.length > 0 && group.titles.every((title) => selected[`title:${title.id}`]);
                return <div key={group.key} className="rounded-lg border border-blue-200 bg-white p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-black">{group.author} · 작품 {group.titles.length}개</p>
                    <button type="button" disabled={isDeleting || resumeRun !== null} onClick={() => setSelected((current) => ({ ...current, ...Object.fromEntries(group.titles.map((title) => [`title:${title.id}`, !allSelected])) }))} className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-bold disabled:opacity-50">
                      {allSelected ? "이 작가 작품 선택 해제" : "이 작가 작품 모두 선택"}
                    </button>
                  </div>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs font-bold text-[var(--muted)]">작품 목록 및 일치 URL 보기</summary>
                    <ul className="mt-2 max-h-40 overflow-auto rounded-lg bg-[var(--background)] p-2 text-xs leading-5">
                      {group.titles.map((title) => <li key={title.id}>{title.title} <span className="font-mono text-[var(--muted)]">({title.slug})</span></li>)}
                    </ul>
                    <UrlList urls={group.sourceUrls} />
                  </details>
                </div>;
              })}
            </div>
          </section> : null}
          {preview.targets.length ? <ul className="mt-4 divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
            {preview.targets.map((target) => <li key={target.key} className="flex gap-3 p-3">
              <input type="checkbox" checked={isCoveredBySelectedTitle(target, selected) || Boolean(selected[target.key])} disabled={isCoveredBySelectedTitle(target, selected) || isDeleting || resumeRun !== null} onChange={(event) => setSelected((current) => ({ ...current, [target.key]: event.target.checked }))} className="mt-1 h-4 w-4 accent-[var(--accent)]" aria-label={`${target.title} 선택`} />
              <div className="min-w-0 flex-1">
                <p className="font-bold">{target.kind === "title" ? "작품 전체" : `챕터 ${target.chapterNumber}`} · {target.title}</p>
                <p className="mt-1 break-all font-mono text-xs text-[var(--muted)]">/{target.slug}</p>
                <p className="mt-1 text-xs text-[var(--muted)]">일치 URL {target.sourceUrls.length}개</p>
                {isCoveredBySelectedTitle(target, selected) ? <p className="mt-1 text-xs font-bold text-amber-700">같은 작품 전체 삭제에 포함되어 별도 삭제 선택이 필요 없습니다.</p> : null}
              </div>
            </li>)}
          </ul> : null}

          {preview.invalidUrls.length || preview.unmatchedUrls.length ? <details className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
            <summary className="cursor-pointer text-sm font-black text-amber-900">처리되지 않는 URL {preview.invalidUrls.length + preview.unmatchedUrls.length}개</summary>
            {preview.invalidUrls.length ? <div className="mt-3"><p className="text-xs font-black text-amber-900">지원하지 않는 주소 형식</p><UrlList urls={preview.invalidUrls} /></div> : null}
            {preview.unmatchedUrls.length ? <div className="mt-3"><p className="text-xs font-black text-amber-900">사이트에서 일치 항목을 찾지 못함</p><UrlList urls={preview.unmatchedUrls} /></div> : null}
          </details> : null}

          {selectable.length ? <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-4">
            <p className="max-w-xl text-xs leading-5 text-[var(--muted)]">삭제 후 복구할 수 없습니다. 작품 전체를 선택하면 해당 작품의 모든 챕터와 저장된 미디어가 함께 삭제됩니다.</p>
            <button type="button" disabled={isDeleting || resumeRun !== null || selectedTargets.length === 0} onClick={runDelete} className="rounded-xl bg-red-700 px-5 py-3 text-sm font-black text-white disabled:opacity-50">
              {isDeleting ? `삭제 처리 중… ${deleteProgress?.complete ?? 0}/${deleteProgress?.total ?? 0} 묶음` : `선택 항목 ${selectedTargets.length}개 영구 삭제`}
            </button>
          </div> : null}
        </div>
      ) : null}

      {result ? <p role="status" className={`rounded-xl border p-4 text-sm font-bold ${result.success ? "border-green-200 bg-green-50 text-green-900" : "border-red-200 bg-red-50 text-red-900"}`}>
        {result.success ? `삭제 완료: 작품 ${result.deletedTitles}개, 챕터 ${result.deletedChapters}개. 관련 사이트맵 경로를 갱신하고 IndexNow에 알렸습니다.` : `${result.error ?? "삭제 중 오류가 발생했습니다."}${result.deletedTitles + result.deletedChapters ? ` 삭제 완료된 항목: 작품 ${result.deletedTitles}개, 챕터 ${result.deletedChapters}개.` : ""}`}
      </p> : null}
      {resumeRun && !isDeleting ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
        <p className="text-sm font-bold text-amber-950">진행 {resumeRun.nextBatch}/{resumeRun.totalBatches} 묶음 · 이미 완료된 삭제는 유지됩니다.</p>
        <div className="flex gap-2">
          <button type="button" onClick={() => processDeletion(resumeRun)} className="rounded-lg bg-[var(--foreground)] px-4 py-2 text-xs font-black text-[var(--background)]">남은 삭제 이어서 진행</button>
          <button type="button" onClick={runPreview} className="rounded-lg border border-amber-300 px-4 py-2 text-xs font-black text-amber-950">URL 다시 조회</button>
        </div>
      </div> : null}
    </section>
  );
}

function isCoveredBySelectedTitle(target: CopyrightRemovalPreview["targets"][number], selected: Record<string, boolean>) {
  return target.kind === "chapter" && Boolean(selected[`title:${target.titleId}`]);
}

function UrlList({ urls }: { urls: string[] }) {
  return <ul className="mt-2 max-h-44 overflow-auto rounded-lg bg-white/70 p-2 font-mono text-[11px] leading-5">{urls.map((url, index) => <li key={`${url}-${index}`} className="break-all">{url}</li>)}</ul>;
}
