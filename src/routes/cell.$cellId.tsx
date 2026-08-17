/**
 * 화면 ③ 구간 상세 — 상세서 §5.3
 *
 * 목적: 특정 격자가 **왜** 위험한지 설명하고 대안을 제시한다.
 *
 * 핵심 제약:
 *  - Gemini `reasoning` 원문 미노출 (§5.3·§1.4) — 시민용 쿼리가 아예 안 가져온다
 *  - 주간·야간 점수 병기, 15점 이상 차이 시 강조 (§5.3)
 *  - 하단 면책 고지 (§1.4)
 */
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AppShell } from "@/components/app-shell";
import { Badge, Button, Card, ErrorState, Skeleton, useLoadingPhase } from "@/components/base";
import { NaverMap } from "@/components/map/naver-map";
import { RiskScore } from "@/components/risk";
import { FactorList } from "@/features/cell-detail/factor-list";
import { cellQuery } from "@/lib/data";
import { toFetchState } from "@/lib/fetch-state";
import { NAVER_MAP_KEY_ID } from "@/lib/naver-map";
import { DATA_SOURCES, gradeOf, isNightNow } from "@/lib/risk";

export const Route = createFileRoute("/cell/$cellId")({
  head: () => ({ meta: [{ title: "구간 상세 · 성남 세이프워크" }] }),
  component: CellDetailScreen,
});

/** §5.3 — 주야간 점수가 15점 이상 벌어지면 강조한다 */
const NIGHT_GAP_THRESHOLD = 15;

function CellDetailScreen() {
  const { cellId } = Route.useParams();
  const query = useQuery(cellQuery(cellId));
  const state = toFetchState(query, "구간 정보를 불러오지 못했습니다.");
  const phase = useLoadingPhase(state.status === "loading");

  if (state.status === "loading") {
    return (
      <AppShell title="구간 상세" disclaimer back>
        <h1 className="sr-only">구간 상세</h1>
        <div className="flex flex-col gap-4 p-4" aria-busy="true">
          {phase !== "hidden" ? (
            <>
              <Skeleton style={{ height: "11.25rem" }} />
              <Skeleton style={{ height: "2rem", width: "50%" }} />
              <Skeleton style={{ height: "6rem" }} />
              <Skeleton style={{ height: "14rem" }} />
            </>
          ) : null}
        </div>
      </AppShell>
    );
  }

  if (state.status === "error") {
    return (
      <AppShell title="구간 상세" disclaimer back>
        <h1 className="sr-only">구간 상세</h1>
        <ErrorState
          title="구간 정보를 불러오지 못했습니다"
          description="네트워크 상태를 확인한 뒤 다시 시도해 주세요."
          retryable={state.retryable}
          onRetry={() => void query.refetch()}
        />
      </AppShell>
    );
  }

  // §9.5 — 없는 구간은 404로 처리한다. 내부 구조를 드러내지 않는다.
  if (state.status === "empty") throw notFound();
  // §7.2 idle — 아직 시작하지 않은 쿼리는 아무것도 렌더하지 않는다.
  if (state.status !== "success") return null;

  const cell = state.data;
  if (!cell) throw notFound();
  const day = cell.score;
  const night = cell.score_night;
  const showNightFirst = isNightNow();
  const primary = showNightFirst ? (night ?? day) : day;
  const meta = gradeOf(primary, cell.confidence);
  const unknown = meta.grade === "unknown";

  const nightGap =
    day !== null && night !== null && night - day >= NIGHT_GAP_THRESHOLD ? night - day : null;

  return (
    <AppShell title="구간 상세" disclaimer back>
      <div className="mx-auto flex max-w-2xl flex-col gap-5 pb-8">
        {/* §5.3 미니맵 — 높이 180px, 해당 격자 확대 */}
        <div className="h-45 w-full" style={{ backgroundColor: "var(--map-canvas)" }}>
          {NAVER_MAP_KEY_ID ? (
            <NaverMap
              ariaLabel="이 구간의 위치를 보여주는 미니맵"
              cells={[cell]}
              selectedDong={cell.dong}
              night={showNightFirst}
              selectedId={cell.cell_id}
              onSelect={() => undefined}
              initialCenter={{ lat: cell.center_lat, lng: cell.center_lng }}
              initialZoom={16}
            />
          ) : null}
        </div>

        <div className="flex flex-col gap-5 px-4">
          <h1 className="text-h3">
            {cell.gu} {cell.dong} 일대
          </h1>

          <Card>
            <RiskScore score={primary} confidence={cell.confidence} variant="display" showBar />

            {/* §5.3 — 주간·야간 두 값을 병기한다 */}
            {!unknown ? (
              <p className="text-body-sm mt-3" style={{ color: "var(--muted-foreground)" }}>
                주간 <span className="num">{day ?? "—"}</span>
                {" · "}
                야간 <span className="num">{night ?? "—"}</span>
              </p>
            ) : null}

            {nightGap !== null ? (
              <div className="mt-3">
                <Badge tone="warning">야간에 특히 유의가 필요한 구간입니다 (야간 {night}점)</Badge>
              </div>
            ) : null}

            {/* §9.4 — 야간 데이터가 없어 주간 값으로 대체한 경우 */}
            {showNightFirst && night === null && day !== null ? (
              <div className="mt-3">
                <Badge tone="info">야간 데이터가 없어 주간 기준으로 표시합니다</Badge>
              </div>
            ) : null}
          </Card>

          <section className="flex flex-col gap-2">
            <h2 className="text-h4">이 구간이 위험한 이유</h2>
            {unknown ? (
              <p className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
                이 구간은 분석에 필요한 정보가 부족합니다. 점수를 추정해 보여드리지 않습니다.
              </p>
            ) : (
              <Card style={{ padding: 0 }}>
                <FactorList components={cell.components} total={primary ?? 0} />
              </Card>
            )}
          </section>

          <div className="flex flex-col gap-2">
            <Button variant="primary" size="lg" fullWidth asChild>
              <Link to="/route" search={{ avoid: cell.cell_id }}>
                이 구간을 피하는 경로 찾기
              </Link>
            </Button>
            <Button variant="secondary" fullWidth asChild>
              <Link to="/report">이 지점 제보하기</Link>
            </Button>
          </div>

          <div className="flex flex-col gap-1">
            <p className="text-caption" style={{ color: "var(--muted-foreground)" }}>
              분석 기준: {cell.analyzed_at || "—"} · 모델 {cell.model_version}
            </p>
            {/* 출처 표기는 ODbL·공공누리의 라이선스 의무다. 지우지 않는다. */}
            <p className="text-caption" style={{ color: "var(--muted-foreground)" }}>
              데이터 출처: {DATA_SOURCES.join(" · ")}
            </p>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
