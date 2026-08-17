/**
 * 개선 우선구역 — 상세서 §5.5, §1.4
 *
 * ⚠ **행정동 실명 랭킹은 이 화면에만 존재한다 (8-4).**
 * 시민 화면(①③)에서 `○○동 1위`를 노출하면 낙인이 된다. 여기는 예산·인력을
 * 배분할 담당자가 보는 화면이므로 순위가 목적 자체다.
 *
 * 무한 스크롤을 쓰지 않는 이유(§5.5): 담당자는 "몇 번째 항목까지 검토했는지"를
 * 기억해야 한다. 스크롤 위치는 그 기준이 되지 못한다.
 */
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";

import { Badge, Button } from "@/components/base";
import { RiskScore } from "@/components/risk";
import { contributions, gradeOf } from "@/lib/risk";
import type { GridCell } from "@/lib/data";

/** §5.5 — 100행을 넘으면 페이지네이션 */
const PAGE_SIZE = 100;

type SortKey = "score" | "score_night" | "dong";
type SortDir = "asc" | "desc";

const COLUMNS: { key: SortKey | null; label: string; sortable: boolean }[] = [
  { key: null, label: "순위", sortable: false },
  { key: "dong", label: "행정동", sortable: true },
  { key: null, label: "격자", sortable: false },
  { key: "score", label: "주간 위험도", sortable: true },
  { key: "score_night", label: "야간 위험도", sortable: true },
  { key: null, label: "주요 요인", sortable: false },
  { key: null, label: "상세", sortable: false },
];

function topFactors(cell: GridCell): string[] {
  return contributions(cell.components)
    .filter((row) => row.key !== "__etc")
    .slice(0, 2)
    .map((row) => row.label);
}

export function PriorityTable({ cells }: { cells: readonly GridCell[] }) {
  const [sortKey, setSortKey] = useState<SortKey>("score");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [page, setPage] = useState(0);

  const sorted = useMemo(() => {
    // 점수가 없는 격자는 우선순위 판단의 대상이 아니다 (§9.4).
    const scored = cells.filter((c) => c.score !== null && c.confidence >= 0.5);
    const dir = sortDir === "asc" ? 1 : -1;

    return [...scored].sort((a, b) => {
      if (sortKey === "dong") return dir * `${a.gu} ${a.dong}`.localeCompare(`${b.gu} ${b.dong}`);
      const av = (sortKey === "score" ? a.score : a.score_night) ?? -1;
      const bv = (sortKey === "score" ? b.score : b.score_night) ?? -1;
      return dir * (av - bv);
    });
  }, [cells, sortKey, sortDir]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const current = Math.min(page, pageCount - 1);
  const rows = sorted.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  function toggleSort(key: SortKey) {
    if (key === sortKey) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      // 위험도는 높은 것부터, 이름은 가나다순이 기본이다.
      setSortDir(key === "dong" ? "asc" : "desc");
    }
    setPage(0);
  }

  function ariaSort(key: SortKey | null): "ascending" | "descending" | "none" | undefined {
    if (key === null) return undefined;
    if (key !== sortKey) return "none";
    return sortDir === "asc" ? "ascending" : "descending";
  }

  if (sorted.length === 0) {
    return (
      <p className="text-body-sm py-8 text-center" style={{ color: "var(--muted-foreground)" }}>
        표시할 구간이 없습니다.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-body-sm" aria-live="polite" style={{ color: "var(--muted-foreground)" }}>
        분석된 구간 <span className="num">{sorted.length}</span>곳 · {current + 1} / {pageCount}{" "}
        페이지
      </p>

      {/* 데스크톱 — 표 (§5.5 7열) */}
      <div className="table-scroll hidden lg:block" style={{ maxHeight: "60vh" }}>
        <table className="w-full border-collapse text-left">
          <thead
            className="sticky top-0"
            style={{ backgroundColor: "var(--card)", zIndex: "var(--z-sticky)" }}
          >
            <tr style={{ borderBottom: "2px solid var(--border)" }}>
              {COLUMNS.map((col) => (
                <th
                  key={col.label}
                  scope="col"
                  aria-sort={ariaSort(col.key)}
                  className="text-label px-3 py-2 whitespace-nowrap"
                >
                  {col.sortable && col.key ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(col.key as SortKey)}
                      className="inline-flex items-center gap-1 font-semibold"
                      style={{ cursor: "pointer" }}
                    >
                      {col.label}
                      <span aria-hidden="true">
                        {col.key === sortKey ? (sortDir === "asc" ? "▲" : "▼") : "↕"}
                      </span>
                    </button>
                  ) : (
                    col.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((cell, index) => {
              const rank = current * PAGE_SIZE + index + 1;
              const meta = gradeOf(cell.score, cell.confidence);
              return (
                <tr
                  key={cell.cell_id}
                  style={{ borderBottom: "1px solid var(--border)", height: "3rem" }}
                >
                  <td className="num px-3 py-2">{rank}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {cell.gu} {cell.dong}
                  </td>
                  <td className="num px-3 py-2" style={{ color: "var(--muted-foreground)" }}>
                    {cell.cell_id}
                  </td>
                  <td className="px-3 py-2">
                    <RiskScore score={cell.score} confidence={cell.confidence} variant="inline" />
                  </td>
                  <td className="num px-3 py-2">{cell.score_night ?? "—"}</td>
                  <td className="px-3 py-2">
                    <span className="flex flex-wrap gap-1">
                      {topFactors(cell).map((label) => (
                        <Badge key={label} tone="neutral" icon={null}>
                          {label}
                        </Badge>
                      ))}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <Link
                      to="/cell/$cellId"
                      params={{ cellId: cell.cell_id }}
                      className="text-body-sm font-semibold underline"
                      style={{ color: "var(--accent)" }}
                    >
                      <span className="sr-only">
                        {cell.gu} {cell.dong} {meta.adminLabel}{" "}
                      </span>
                      보기
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* 모바일 — 카드 리스트. 표를 가로 스크롤시키지 않는다 (8-9) */}
      <ul className="flex list-none flex-col gap-2 lg:hidden">
        {rows.map((cell, index) => (
          <li
            key={cell.cell_id}
            className="flex items-center gap-3 rounded-[10px] p-3"
            style={{ border: "1px solid var(--border)", backgroundColor: "var(--card)" }}
          >
            <span className="num text-h4 w-8 shrink-0 text-center">
              {current * PAGE_SIZE + index + 1}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <Link
                to="/cell/$cellId"
                params={{ cellId: cell.cell_id }}
                className="text-body font-semibold"
              >
                {cell.gu} {cell.dong}
              </Link>
              <span className="text-caption num" style={{ color: "var(--muted-foreground)" }}>
                {cell.cell_id} · 야간 {cell.score_night ?? "—"}
              </span>
            </div>
            <RiskScore score={cell.score} confidence={cell.confidence} variant="inline" />
          </li>
        ))}
      </ul>

      {pageCount > 1 ? (
        <nav className="flex items-center justify-center gap-2" aria-label="페이지 이동">
          <Button
            variant="secondary"
            size="sm"
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            이전
          </Button>
          <span className="text-body-sm num">
            {current + 1} / {pageCount}
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={current >= pageCount - 1}
            onClick={() => setPage(current + 1)}
          >
            다음
          </Button>
        </nav>
      ) : null}
    </div>
  );
}
