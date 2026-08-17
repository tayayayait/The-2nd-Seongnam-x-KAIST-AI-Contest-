/**
 * RouteCard — 상세서 §4.3, §5.2
 *
 * 공공데이터 기반 위험도 및 경로별 상세 근거 표시
 * - 요인별 점수 및 기여도 막대
 * - 사고 이력 / 어린이보호구역 / 보도 분리 / 야간 조도 등 실측 데이터 근거
 * - 안전 추천 경로의 경우 구체적인 데이터 기반 추천 사유 표시
 * - 카드 선택 시 자동 확장(Expand) 상세 패널
 *
 * ⚠ **AI 근거와 공공데이터 근거를 같은 줄에 섞지 않는다.**
 *   점수·요인 막대는 `route_risk()`와 `model.mjs`에서 나온 측정값이고, `AI 선택`
 *   문장은 그 측정값들을 모델이 비교한 결과다. 나란히 놓으면 모델 서술이
 *   측정값과 같은 무게로 읽힌다 (§1.4). 그래서 AI 근거는 자기 블록에 두고
 *   `AI 선택`이라고 이름을 붙인다.
 */
import { Badge, SelectableCard } from "@/components/base";
import { RiskBar, RiskScore } from "@/components/risk";
import { COMPONENT_MAP, COMPONENT_DATA_SOURCES, type ComponentKey } from "@/lib/risk";
import type { RouteResult } from "@/lib/route-provider";

export function RouteCard({
  route,
  selected,
  onSelect,
  recommended,
  shortest,
  recommendationReason,
  aiSelected = false,
}: {
  route: RouteResult;
  selected: boolean;
  onSelect: () => void;
  recommended: boolean;
  shortest: boolean;
  recommendationReason?: string | null | undefined;
  /** 이 카드의 라벨을 AI가 골랐는가. `최단 거리`는 항상 false다 (알고리즘이 정한다). */
  aiSelected?: boolean;
}) {
  const score = route.risk?.weighted_score ?? null;
  const km = (route.distanceM / 1000).toFixed(1);
  const evidence = route.evidence;
  const components = route.components;

  // 기여도 상위 요인들 정렬
  const factorRows = Object.entries(components)
    .filter(([_, v]) => v > 0)
    .sort((a, b) => b[1] - a[1]);

  const maxFactorVal = Math.max(...factorRows.map((r) => r[1]), 1);

  return (
    <SelectableCard selected={selected} onSelect={onSelect} className="min-h-37 gap-3">
      {/* 1. 경로 헤더: 이름 & 배지 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-h4 font-bold">{route.label}</span>
          {recommended ? <Badge tone="info">권장</Badge> : null}
          {shortest ? <Badge tone="neutral">최단</Badge> : null}
          {aiSelected ? (
            <Badge tone="neutral" icon={<span className="text-[11px]">🤖</span>}>
              AI 선택
            </Badge>
          ) : null}
          {route.approximate ? <Badge tone="warning">대략 경로</Badge> : null}
        </div>
        <span className="text-caption text-muted-foreground font-medium">
          {selected ? "선택됨 · 상세 근거 표시" : "클릭하여 상세 근거 확인"}
        </span>
      </div>

      {/* 2. 위험도 점수 및 바 */}
      <div className="flex flex-col gap-1.5">
        <RiskScore score={score} variant="card" />
        <RiskBar score={score} height={8} />
      </div>

      {/* 3. 소요 시간 및 거리 */}
      <p className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
        도보 <span className="num font-semibold text-foreground">{route.durationMin}</span>분 ·{" "}
        <span className="num font-semibold text-foreground">{km}</span>km
        {route.deltaMin !== 0 ? (
          <>
            {" · "}
            <span
              className="num font-semibold"
              style={{
                color: route.deltaMin > 0 ? "var(--muted-foreground)" : "var(--success)",
              }}
            >
              {route.deltaMin > 0 ? `+${route.deltaMin}` : route.deltaMin}분
            </span>
          </>
        ) : null}
      </p>

      {/* 4. 실제 공공데이터 기반 핵심 지표 칩 */}
      {evidence.items.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {evidence.items.map((item, idx) => (
            <span
              key={idx}
              className="text-caption inline-flex items-center rounded-md px-2 py-0.5 font-medium"
              style={{
                backgroundColor: "var(--muted)",
                color: "var(--secondary)",
                border: "1px solid var(--border)",
              }}
            >
              {item}
            </span>
          ))}
        </div>
      ) : null}

      {/*
        5. AI 선택 근거 — 카드를 펼치지 않아도 보인다.
        펼침 안에 두면 "왜 이 경로가 안전 우선인가"를 클릭해야만 알 수 있는데,
        그 이유야말로 카드를 고르기 전에 필요한 정보다.
      */}
      {aiSelected && route.aiReason ? (
        <p
          className="text-caption flex items-start gap-1.5 rounded-md px-2 py-1.5"
          style={{ backgroundColor: "var(--muted)", color: "var(--secondary)" }}
        >
          <span aria-hidden="true">🤖</span>
          <span className="leading-relaxed">
            <span className="font-semibold">AI 선택 근거: </span>
            {route.aiReason}
          </span>
        </p>
      ) : null}

      {/* 6. 카드 선택 시 자동 확장되는 상세 위험 근거 패널 (Auto Expand) */}
      {selected ? (
        <div className="mt-2 flex flex-col gap-3 rounded-lg border border-border/80 bg-muted/40 p-3 pt-3">
          <div className="flex items-center justify-between border-b border-border/60 pb-2">
            <span className="text-body-sm font-bold">📊 공공데이터 기반 위험 요인 분석</span>
            <span className="text-caption text-muted-foreground">요인별 기여 점수</span>
          </div>

          {/* 권장 경로 추천 근거 (있는 경우) */}
          {recommended && recommendationReason ? (
            <div className="rounded-md border border-info/30 bg-badge-info-bg p-2.5 text-body-sm text-badge-info-fg">
              <span className="font-semibold">💡 안전 경로 추천 근거: </span>
              {recommendationReason}
            </div>
          ) : null}

          {/* 요인별 상세 기여도 막대 그래프 */}
          {factorRows.length > 0 ? (
            <div className="flex flex-col gap-2.5">
              {factorRows.map(([key, val]) => {
                const meta = COMPONENT_MAP[key];
                const source = COMPONENT_DATA_SOURCES[key as ComponentKey];
                const pct = Math.round((val / maxFactorVal) * 100);

                return (
                  <div key={key} className="flex flex-col gap-1 text-caption">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="h-2 w-2 rounded-full shrink-0"
                          style={{ backgroundColor: meta?.color ?? "var(--secondary)" }}
                        />
                        <span className="font-semibold text-foreground">{meta?.label ?? key}</span>
                        {source ? (
                          <span className="text-[11px] text-muted-foreground truncate max-w-[180px] sm:max-w-[240px]">
                            ({source.source.split(" ")[0]})
                          </span>
                        ) : null}
                      </div>
                      <span className="num font-bold text-foreground">{val}점</span>
                    </div>

                    {/* 막대 */}
                    <div
                      className="h-2 w-full overflow-hidden rounded-full"
                      style={{ backgroundColor: "var(--muted)" }}
                    >
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: meta?.color ?? "var(--accent)",
                        }}
                      />
                    </div>

                    {/* 설명 */}
                    {source ? (
                      <span className="text-[11px] text-muted-foreground">
                        {source.description}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-caption text-muted-foreground">
              이 경로 구간에는 두드러진 위험 요인이 감지되지 않았습니다.
            </p>
          )}

          {/* 데이터 출처 고지 */}
          <div className="border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
            데이터 출처: 도로교통공단 TAAS · OpenStreetMap · NASA SRTM · 공공데이터포털
          </div>
        </div>
      ) : null}

      {/* §9.4 — 분석 정보가 없는 구간이 섞였을 때 알린다 */}
      {route.risk && route.risk.unknown_length_m > 0 ? (
        <p className="text-caption" style={{ color: "var(--muted-foreground)" }}>
          일부 구간({Math.round(route.risk.unknown_length_m)}m)은 분석 정보가 부족합니다.
        </p>
      ) : null}
    </SelectableCard>
  );
}
