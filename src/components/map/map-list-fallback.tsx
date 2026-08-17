/**
 * 지도의 표 대안 — 상세서 §5.1 (접근성 필수)
 *
 * 지도는 스크린리더로 읽을 수 없다. **동등한 정보를 표로 제공한다.**
 * SDK 로드·인증 실패 시에도 이 화면으로 자동 전환한다 (§9.3).
 *
 * 낙인 방지(§1.4): 여기서 행정동을 보여주는 것은 위치 표기이지 순위가 아니다.
 * 기본 정렬은 위험도지만 "○○동 1위" 같은 순위 라벨을 붙이지 않는다.
 */
import { useMemo, useState } from "react";

import { RiskScore } from "../risk";
import { CaretDownIcon, CaretUpIcon } from "../icons";
import { contributions, gradeOf } from "@/lib/risk";
import type { GridCell } from "@/lib/data";

type SortKey = "score" | "dong";
type SortDir = "asc" | "desc";

export function MapListFallback({
  cells,
  night,
  onSelect,
}: {
  cells: GridCell[];
  night: boolean;
  onSelect: (cell: GridCell) => void;
}) {
  const [sortKey, setSortKey] = useState<SortKey>("score");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  const rows = useMemo(() => {
    const scoreOf = (c: GridCell) => (night ? c.score_night : c.score);
    const sorted = [...cells].sort((a, b) => {
      if (sortKey === "dong") {
        const cmp = `${a.gu}${a.dong}`.localeCompare(`${b.gu}${b.dong}`, "ko");
        return sortDir === "asc" ? cmp : -cmp;
      }
      // 점수 없음은 항상 뒤로 보낸다.
      const sa = scoreOf(a);
      const sb = scoreOf(b);
      if (sa === null && sb === null) return 0;
      if (sa === null) return 1;
      if (sb === null) return -1;
      return sortDir === "asc" ? sa - sb : sb - sa;
    });
    return sorted;
  }, [cells, night, sortKey, sortDir]);

  function toggleSort(key: SortKey) {
    if (key === sortKey) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "score" ? "desc" : "asc");
    }
  }

  function ariaSort(key: SortKey): "ascending" | "descending" | "none" {
    if (key !== sortKey) return "none";
    return sortDir === "asc" ? "ascending" : "descending";
  }

  if (rows.length === 0) {
    return (
      <p
        className="text-body-sm px-4 py-8 text-center"
        style={{ color: "var(--muted-foreground)" }}
      >
        조건에 맞는 구간이 없습니다. 필터를 조정해 보세요.
      </p>
    );
  }

  return (
    <div className="table-scroll">
      <table className="w-full border-collapse">
        <caption className="sr-only">
          성남시 보행 위험 구간 목록. 행정동, 위험도, 등급, 주요 요인 순으로 표시됩니다.
        </caption>
        <thead>
          <tr>
            <SortableHeader
              label="행정동"
              sort={ariaSort("dong")}
              onClick={() => toggleSort("dong")}
            />
            <SortableHeader
              label="위험도"
              sort={ariaSort("score")}
              onClick={() => toggleSort("score")}
            />
            <th scope="col" className="text-overline px-3 py-2 text-left">
              주요 요인
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((cell) => {
            const score = night ? cell.score_night : cell.score;
            const meta = gradeOf(score, cell.confidence);
            const factors = contributions(cell.components).slice(0, 2);
            return (
              <tr key={cell.cell_id} className="border-t" style={{ borderColor: "var(--border)" }}>
                <th scope="row" className="text-body-sm px-3 py-3 text-left font-semibold">
                  <button
                    type="button"
                    onClick={() => onSelect(cell)}
                    className="text-left underline-offset-2 hover:underline"
                    style={{ color: "var(--accent)", cursor: "pointer" }}
                  >
                    {cell.gu} {cell.dong}
                  </button>
                </th>
                <td className="px-3 py-3">
                  {/* §2.3 — 숫자 + 등급 + 색상 3중 병기를 RiskScore가 강제한다 */}
                  <RiskScore score={score} confidence={cell.confidence} />
                </td>
                <td className="text-body-sm px-3 py-3" style={{ color: "var(--muted-foreground)" }}>
                  {meta.grade === "unknown" || factors.length === 0
                    ? "—"
                    : factors.map((f) => f.label).join(" · ")}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SortableHeader({
  label,
  sort,
  onClick,
}: {
  label: string;
  sort: "ascending" | "descending" | "none";
  onClick: () => void;
}) {
  return (
    <th scope="col" aria-sort={sort} className="px-3 py-2 text-left">
      <button
        type="button"
        onClick={onClick}
        className="text-overline inline-flex items-center gap-1"
        style={{ cursor: "pointer" }}
      >
        {label}
        {sort === "ascending" ? (
          <CaretUpIcon size={12} aria-hidden="true" />
        ) : sort === "descending" ? (
          <CaretDownIcon size={12} aria-hidden="true" />
        ) : null}
      </button>
    </th>
  );
}
