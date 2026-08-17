/**
 * 격자/구간 상세 시트 — Phase 4 및 Phase 6
 *
 * 낙인 방지(§1.4): 위치 표기(`수정구 태평동 일대`)는 허용하지만
 * "○○동 1위" 같은 **행정동 실명 순위는 시민 화면에 노출하지 않는다.**
 * 랭킹은 도로구간 단위로 지도와 양방향 연동된다.
 */
import { Link } from "@tanstack/react-router";

import { BottomSheet, Button, SidePanel, Skeleton, type SheetSnap } from "@/components/base";
import { CaretRightIcon } from "@/components/icons";
import { ContributionBars, EvidenceList, RiskScore } from "@/components/risk";
import { gradeOf } from "@/lib/risk";
import type { GridCell, LinkDetail } from "@/lib/data";

/**
 * 위험 구간 TOP 5 — Phase 4
 *
 * 지도만으로는 "어디부터 봐야 하는지" 우선순위가 안 보인다.
 * 순위 리스트가 결정을 돕고 항목을 누르면 해당 구간으로 지도 이동 및 강조된다.
 */
export function TopRiskList({
  items,
  night,
  onSelect,
}: {
  items: { id: string; label: string; score: number }[];
  night: boolean;
  onSelect: (id: string) => void;
}) {
  if (items.length === 0) return null;

  return (
    <div className="flex flex-col gap-1 pb-2">
      <p className="text-overline px-2">주요 위험 구간 TOP {items.length}</p>
      <ol className="flex flex-col gap-1">
        {items.map((item, i) => {
          const meta = gradeOf(item.score, 1);
          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => onSelect(item.id)}
                className="group flex min-h-11 w-full items-center gap-3 rounded-[8px] px-2 text-left hover:bg-[var(--muted)] active:scale-[0.99] transition-all cursor-pointer"
                aria-label={`${i + 1}위 ${item.label}, 위험도 ${item.score}점, 100점 만점. 클릭 시 해당 경로로 확대`}
                title="클릭 시 지도에서 해당 경로를 확대합니다"
              >
                <span
                  className="text-caption tabular-nums font-semibold"
                  style={{ color: "var(--muted-foreground)" }}
                >
                  {i + 1}
                </span>
                <span className="text-body-sm flex-1 truncate font-medium group-hover:text-[var(--primary)] transition-colors">
                  {item.label}
                </span>
                <span className="text-body-sm tabular-nums font-semibold">{item.score}</span>
                {/* 색 + 길이 이중 인코딩. 색약·흑백에서도 순위가 읽힌다 */}
                <span
                  aria-hidden="true"
                  className="h-2 shrink-0 rounded-full"
                  style={{
                    width: `${Math.max(12, item.score * 0.6)}px`,
                    backgroundColor: `var(--risk-${meta.grade === "unknown" ? "unknown" : meta.grade})`,
                  }}
                />
                <CaretRightIcon
                  size={14}
                  className="shrink-0 text-[var(--muted-foreground)] group-hover:translate-x-0.5 group-hover:text-[var(--primary)] transition-all"
                  aria-hidden="true"
                />
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export interface DongDetailSummary {
  dong: string;
  gu: string;
  avgScore: number | null;
  cellCount: number;
  priorityCount: number;
  components: Record<string, number>;
}

/**
 * 선택된 도로구간의 상세 — 지도 폴리라인 클릭의 착지점.
 *
 * 이 화면이 이 서비스의 약속을 지키는 자리다: 점수 옆에 **왜 그 점수인지**를
 * 두 층위로 같이 놓는다. 요인별 기여도(산출 결과)와 공공데이터 원본
 * 레코드(검증 가능한 근거)를 함께 보여준다 (§1.3·§5.3).
 */
function SegmentBody({ detail, night }: { detail: LinkDetail; night: boolean }) {
  const score = night ? (detail.score_night ?? detail.score) : detail.score;
  const meta = gradeOf(score, detail.confidence);
  const unknown = meta.grade === "unknown";

  return (
    <div className="flex flex-col gap-4 pb-5">
      <div
        className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium"
        style={{
          backgroundColor: "var(--accent-subtle, rgba(3, 105, 161, 0.08))",
          color: "var(--accent, #0284c7)",
          border: "1px solid var(--accent, #0284c7)",
        }}
      >
        <span className="inline-block h-2 w-2 rounded-full animate-pulse bg-[var(--accent)]" />
        <span>
          지도 상에 <strong>굵게 강조된 도로 구간</strong>의 보행 분석입니다.
        </span>
      </div>

      <RiskScore score={score} confidence={detail.confidence} variant="card" showBar />

      <p className="text-caption" style={{ color: "var(--muted-foreground)" }}>
        구간 길이 약 {Math.round(detail.length_m).toLocaleString()}m
        {night && detail.score_night === null && detail.score !== null
          ? " · 야간 데이터가 없어 주간 기준입니다"
          : null}
      </p>

      {unknown ? (
        <p className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
          이 구간은 분석에 필요한 정보가 부족합니다. 점수를 추정해 보여드리지 않습니다.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <p className="text-overline font-semibold">이 구간이 위험한 이유</p>
            <span className="text-[11px] text-[var(--muted-foreground)]">요인별 기여도</span>
          </div>
          <ContributionBars
            components={detail.components}
            total={score ?? 0}
            showSource
            withDetail
          />
        </div>
      )}

      {/* 산출된 점수가 아니라 그 점수를 만든 원본 기록 */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <p className="text-overline font-semibold">근거가 된 공공데이터 기록</p>
        </div>
        <EvidenceList
          accidents={detail.accidents}
          schoolZones={detail.school_zones}
          features={detail.features}
        />
      </div>

      <div className="flex flex-col gap-2">
        <Button variant="primary" fullWidth asChild>
          <Link to="/route">이 구간을 피하는 경로</Link>
        </Button>
        <Button variant="secondary" fullWidth asChild>
          <Link to="/report">이 구간 제보하기</Link>
        </Button>
      </div>
    </div>
  );
}

export function CellSheet({
  cell,
  linkDetail,
  linkLoading = false,
  linkError = false,
  selectedDong,
  dongSummary,
  areaComponents,
  night,
  snap,
  onSnapChange,
  summary,
  topRisks = [],
  onSelectRisk,
  sidePanelCollapsed,
  onToggleSidePanel,
}: {
  cell: GridCell | null;
  /** 선택된 도로구간의 상세 근거. 지도 폴리라인 클릭 시 채워진다. */
  linkDetail?: LinkDetail | null;
  linkLoading?: boolean;
  linkError?: boolean;
  selectedDong?: string | null;
  dongSummary?: DongDetailSummary | null;
  areaComponents?: Record<string, number>;
  night: boolean;
  snap: SheetSnap;
  onSnapChange: (next: SheetSnap) => void;
  /** 선택된 격자가 없을 때 보여줄 지역 요약 (§5.1 peek 상태) */
  summary: { average: number | null; priorityCount: number };
  /** 위험 구간 TOP 5 (Phase 4) */
  topRisks?: { id: string; label: string; score: number }[];
  onSelectRisk?: (id: string) => void;
  sidePanelCollapsed?: boolean;
  onToggleSidePanel?: (collapsed: boolean) => void;
}) {
  const view = resolveView();

  /*
   * 같은 내용을 두 컨테이너에 넣는다 (상세서 §4.5):
   *   모바일 → BottomSheet (`md:hidden`)
   *   데스크톱 → SidePanel (`hidden md:flex`)
   * 두 클래스가 정확히 배타적이라 동시에 뜨는 일은 없다.
   */
  return (
    <>
      <BottomSheet
        snap={snap}
        onSnapChange={onSnapChange}
        ariaLabel={view.ariaLabel}
        header={view.header}
      >
        {view.body}
      </BottomSheet>
      <SidePanel
        ariaLabel={view.ariaLabel}
        header={view.header}
        collapsed={sidePanelCollapsed}
        onToggleCollapse={onToggleSidePanel}
      >
        {view.body}
      </SidePanel>
    </>
  );

  /** 선택 상태에 따라 헤더·본문을 한 번만 만든다. */
  function resolveView(): { ariaLabel: string; header?: React.ReactNode; body: React.ReactNode } {
    // 0. 도로구간을 선택했을 때 — 가장 구체적인 선택이므로 먼저 처리한다.
    if (linkLoading || linkError || linkDetail) {
      const title = linkDetail?.name ?? "이름 없는 보행 구간";
      const place = linkDetail ? [linkDetail.gu, linkDetail.dong].filter(Boolean).join(" ") : "";

      return {
        ariaLabel: "도로구간 상세",
        header: (
          <div className="flex flex-col">
            <span className="text-overline" style={{ color: "var(--muted-foreground)" }}>
              {place ? `${place} · 도로구간 분석` : "도로구간 분석"}
            </span>
            <h2 className="text-h4 font-bold">{linkLoading ? "구간 분석" : title}</h2>
          </div>
        ),
        body: linkLoading ? (
          <div className="flex flex-col gap-3 pb-5" aria-busy="true">
            <Skeleton style={{ height: "4.5rem" }} />
            <Skeleton style={{ height: "8rem" }} />
          </div>
        ) : linkError || !linkDetail ? (
          // §9.3 — 근거 조회가 실패해도 지도는 살아 있다. 이 영역만 낮춘다.
          <p className="text-body-sm pb-5" style={{ color: "var(--muted-foreground)" }}>
            이 구간의 근거 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.
          </p>
        ) : (
          <SegmentBody detail={linkDetail} night={night} />
        ),
      };
    }

    // 1. 특정 격자(구간)를 선택했을 때
    if (cell) {
      const score = night ? cell.score_night : cell.score;
      const meta = gradeOf(score, cell.confidence);
      const unknown = meta.grade === "unknown";

      return {
        ariaLabel: "구간 상세",
        header: (
          <div className="flex flex-col">
            <span className="text-overline" style={{ color: "var(--muted-foreground)" }}>
              구간 위험도 분석
            </span>
            <h2 className="text-h4 font-bold">
              {cell.gu} {cell.dong} 일대
            </h2>
          </div>
        ),
        body: (
          <div className="flex flex-col gap-4 pb-5">
            <RiskScore score={score} confidence={cell.confidence} variant="card" showBar />

            {night && cell.score_night === null && cell.score !== null ? (
              <p className="text-caption" style={{ color: "var(--muted-foreground)" }}>
                야간 데이터가 없어 주간 기준으로 표시합니다.
              </p>
            ) : null}

            {unknown ? (
              <p className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
                이 구간은 분석에 필요한 정보가 부족합니다.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <p className="text-overline font-semibold">공공데이터 기반 주요 위험 요인</p>
                  <span className="text-[11px] text-[var(--muted-foreground)]">
                    실측 데이터 기반
                  </span>
                </div>
                <ContributionBars
                  components={cell.components}
                  total={score ?? 0}
                  showSource
                  withDetail
                />
              </div>
            )}

            {/* §6.6 정직성 장치 안내 문구 */}
            <div
              className="rounded-[8px] p-2.5 text-[12px] leading-relaxed"
              style={{ backgroundColor: "var(--muted)", color: "var(--muted-foreground)" }}
            >
              ℹ️ <strong>데이터 분석 기준:</strong> 도로교통공단 사고다발지역, NASA SRTM 경사도, OSM
              보행로 등 공공데이터를 융합하여 산출된 위험도입니다.
            </div>

            <div className="flex flex-col gap-2">
              <Button variant="secondary" fullWidth asChild>
                <Link to="/cell/$cellId" params={{ cellId: cell.cell_id }}>
                  이 구간 자세히 보기
                </Link>
              </Button>
              <Button variant="primary" fullWidth asChild>
                <Link to="/route" search={{ avoid: cell.cell_id }}>
                  여기를 피하는 경로
                </Link>
              </Button>
            </div>
          </div>
        ),
      };
    }

    // 2. 특정 동(洞)을 선택했을 때
    if (selectedDong && dongSummary) {
      return {
        ariaLabel: `${dongSummary.dong} 요약`,
        header: (
          <div className="flex flex-col">
            <span className="text-overline" style={{ color: "var(--muted-foreground)" }}>
              행정동 위험도 요약
            </span>
            <h2 className="text-h4 font-bold">
              {dongSummary.gu} {dongSummary.dong}
            </h2>
          </div>
        ),
        body: (
          <div className="flex flex-col gap-4 pb-5">
            <div>
              <p className="text-overline mb-1">동 평균 보행 위험도</p>
              <RiskScore score={dongSummary.avgScore} variant="card" showBar />
            </div>

            <p className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
              개선 우선구역 {dongSummary.priorityCount}곳 (총 {dongSummary.cellCount}개 분석 구역)
            </p>

            {/* 동 종합 공공데이터 위험 요인 */}
            {dongSummary.components && Object.keys(dongSummary.components).length > 0 ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <p className="text-overline font-semibold">
                    이 동이 위험한 주요 이유 (공공데이터)
                  </p>
                  <span className="text-[11px] text-[var(--muted-foreground)]">동 종합 분석</span>
                </div>
                <ContributionBars
                  components={dongSummary.components}
                  total={dongSummary.avgScore ?? 0}
                  showSource
                  withDetail
                />
              </div>
            ) : null}

            {topRisks.length > 0 && onSelectRisk ? (
              <TopRiskList items={topRisks} night={night} onSelect={onSelectRisk} />
            ) : null}

            <p className="text-caption" style={{ color: "var(--muted-foreground)" }}>
              지도의 도로 구간을 탭하면 세부 지점별 분석을 확인할 수 있습니다.
            </p>
          </div>
        ),
      };
    }

    // 3. 기본 상태 — 아무것도 선택하지 않았을 때의 지역 요약
    return {
      ariaLabel: "지역 요약",
      body: (
        <div className="flex flex-col gap-4 pb-5">
          <div>
            <p className="text-overline mb-1">성남시 전체 보행 위험도</p>
            <RiskScore score={summary.average} variant="card" showBar />
          </div>
          <p className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
            개선 우선구역 <strong>{summary.priorityCount}곳</strong>
          </p>

          {/* 성남시 전체 공공데이터 위험 요인 기여도 */}
          {areaComponents && Object.keys(areaComponents).length > 0 ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <p className="text-overline font-semibold">성남시 주요 보행 위험 요인</p>
                <span className="text-[11px] text-[var(--muted-foreground)]">공공데이터 집계</span>
              </div>
              <ContributionBars
                components={areaComponents}
                total={summary.average ?? 0}
                showSource
                withDetail
              />
            </div>
          ) : null}

          {topRisks.length > 0 && onSelectRisk ? (
            <TopRiskList items={topRisks} night={night} onSelect={onSelectRisk} />
          ) : null}

          <p className="text-caption" style={{ color: "var(--muted-foreground)" }}>
            행정동 면이나 도로 구간을 탭하면 해당 지역의 세부 위험 원인을 볼 수 있습니다.
          </p>
        </div>
      ),
    };
  }
}
