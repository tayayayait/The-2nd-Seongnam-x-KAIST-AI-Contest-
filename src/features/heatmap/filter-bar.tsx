/**
 * FilterBar — Phase 4 재구성
 *
 * 3줄(구 칩 / 동 드롭다운 / 등급 칩)을 1줄로 접는다.
 * 상세 필터는 BottomSheet로 옮기고, 여기에는 요약 버튼만 남긴다.
 * 적용 개수를 배지로 보여주므로 접혀 있어도 상태가 읽힌다.
 *
 * ⚠ 주야간 토글은 여기서 제거했다 — AppShell 헤더로 승격했다 (§4-3).
 */
import { useState } from "react";

import { Button, Chip, Modal } from "@/components/base";
import { FilterIcon, ListViewIcon, MapIcon } from "@/components/icons";
import { GRADES, GU_LIST } from "@/lib/risk";

export interface HeatmapFilters {
  gu: string[];
  dong: string | null;
  grades: number[];
  night: boolean;
  view: "map" | "list";
}

const ALL_GRADE_COUNT = GRADES.length;

/** 배지에 띄울 "기본값에서 벗어난 필터" 개수 */
function activeCount(f: HeatmapFilters): number {
  return (
    (f.gu.length > 0 ? 1 : 0) +
    (f.dong !== null ? 1 : 0) +
    (f.grades.length !== ALL_GRADE_COUNT ? 1 : 0)
  );
}

export function FilterBar({
  filters,
  dongOptions,
  onChange,
  onToggleView,
  resultCount,
}: {
  filters: HeatmapFilters;
  dongOptions: string[];
  onChange: (patch: Partial<HeatmapFilters>) => void;
  onToggleView: () => void;
  resultCount: number;
}) {
  const [open, setOpen] = useState(false);
  const count = activeCount(filters);

  function toggleGu(gu: string) {
    const next = filters.gu.includes(gu) ? filters.gu.filter((g) => g !== gu) : [...filters.gu, gu];
    onChange({ gu: next, dong: null });
  }

  function toggleGrade(grade: number) {
    const next = filters.grades.includes(grade)
      ? filters.grades.filter((g) => g !== grade)
      : [...filters.grades, grade].sort((a, b) => a - b);
    onChange({ grades: next });
  }

  return (
    <>
      <div
        className="sticky flex items-center gap-2 border-b px-4 py-2"
        style={{
          top: "var(--header-h)",
          zIndex: "var(--z-sticky)",
          backgroundColor: "var(--header-bg)",
          backdropFilter: "blur(12px)",
          borderColor: "var(--border)",
        }}
      >
        {/* 요약 텍스트 — 접힌 상태에서도 무엇이 걸렸는지 보인다 */}
        <p className="text-body-sm flex-1 truncate" style={{ color: "var(--muted-foreground)" }}>
          {filters.dong ?? (filters.gu.length > 0 ? filters.gu.join(" · ") : "성남시 전체")}
          <span aria-hidden="true"> · </span>
          {resultCount}곳
        </p>

        <Button
          variant="secondary"
          size="md"
          onClick={() => setOpen(true)}
          aria-label={count > 0 ? `필터, ${count}개 적용됨` : "필터"}
        >
          <FilterIcon size={20} aria-hidden="true" />
          <span>필터</span>
          {count > 0 ? (
            <span
              className="text-caption flex min-h-5 min-w-5 items-center justify-center rounded-full px-1"
              style={{ backgroundColor: "var(--primary)", color: "var(--on-primary)" }}
            >
              {count}
            </span>
          ) : null}
        </Button>

        <Button
          variant="icon"
          size="icon-md"
          onClick={onToggleView}
          aria-label={filters.view === "map" ? "목록으로 보기" : "지도로 보기"}
          style={{ border: "1px solid var(--border)" }}
        >
          {filters.view === "map" ? (
            <ListViewIcon size={24} aria-hidden="true" />
          ) : (
            <MapIcon size={24} aria-hidden="true" />
          )}
        </Button>
      </div>

      {/* ── 상세 필터 모달 ─────────────────────────────────── */}
      <Modal open={open} onOpenChange={setOpen} title="필터">
        <div className="flex flex-col gap-5 px-4 pb-6">
          <fieldset>
            <legend className="text-label mb-2">구</legend>
            <div className="flex flex-wrap gap-2">
              {GU_LIST.map((gu) => (
                <Chip key={gu} selected={filters.gu.includes(gu)} onClick={() => toggleGu(gu)}>
                  {gu}
                </Chip>
              ))}
            </div>
          </fieldset>

          {dongOptions.length > 0 ? (
            <div>
              <label htmlFor="dong-filter" className="text-label mb-2 block">
                동
              </label>
              <select
                id="dong-filter"
                className="text-body-sm min-h-11 w-full rounded-[10px] px-3"
                style={{
                  border: "1px solid var(--border)",
                  backgroundColor: "var(--card)",
                  color: "var(--color-fg)",
                }}
                value={filters.dong ?? ""}
                onChange={(e) => onChange({ dong: e.target.value || null })}
              >
                <option value="">전체</option>
                {dongOptions.map((dong) => (
                  <option key={dong} value={dong}>
                    {dong}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <fieldset>
            <legend className="text-label mb-2">위험 등급</legend>
            <div className="flex flex-wrap gap-2">
              {[...GRADES].reverse().map((meta) => (
                <Chip
                  key={meta.grade}
                  selected={filters.grades.includes(meta.grade as number)}
                  onClick={() => toggleGrade(meta.grade as number)}
                >
                  {meta.citizenLabel}
                </Chip>
              ))}
            </div>
          </fieldset>

          <Button
            variant="ghost"
            size="md"
            onClick={() =>
              onChange({ gu: [], dong: null, grades: GRADES.map((g) => g.grade as number) })
            }
          >
            필터 초기화
          </Button>
        </div>
      </Modal>

      <p aria-live="polite" className="sr-only">
        구간 {resultCount}곳이 표시되었습니다.
      </p>
    </>
  );
}
