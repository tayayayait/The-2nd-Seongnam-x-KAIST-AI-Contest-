/**
 * 공공데이터 원천 근거 목록 — 구간 상세 시트
 *
 * `ContributionBars`가 "사고 이력 28점"이라는 **산출 결과**를 보여준다면,
 * 이 컴포넌트는 그 점수가 나온 **원본 레코드 자체**를 보여준다.
 * 도로교통공단이 몇 년도에 어느 지점을 사고다발지역으로 지정했고
 * 사고가 몇 건이었는지까지 내려가야 시민이 숫자를 검증할 수 있다 (§1.3).
 *
 * ⚠ 여기 있는 값은 전부 DB에 적재된 실측 레코드다. 추정치를 섞지 않는다.
 *   근거가 없으면 섹션 자체를 렌더하지 않는다 (§9.4 — 0을 표시하지 않는다).
 */
import { Badge } from "@/components/base";
import type { AccidentRecord, LinkFeatures, SchoolZoneRecord } from "@/lib/data";

/** KOROAD 사고다발지역 category 코드 → 한글 라벨 */
const ACCIDENT_CATEGORY: Record<string, string> = {
  pedestrian: "보행자 사고다발지역",
  oldman: "노인 보행자 사고다발지역",
  child: "어린이 보행자 사고다발지역",
  school_child: "어린이보호구역 사고다발지역",
};

function Section({
  title,
  source,
  children,
}: {
  title: string;
  source: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-overline font-semibold">{title}</p>
        <span className="text-[11px] shrink-0" style={{ color: "var(--muted-foreground)" }}>
          {source}
        </span>
      </div>
      {children}
    </section>
  );
}

/** 라벨 + 값 한 줄. 값이 없으면 호출부에서 걸러 넘긴다. */
function Row({ label, value }: { label: string; value: string }) {
  return (
    <li className="flex items-center justify-between gap-3 py-1">
      <span className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
        {label}
      </span>
      <span className="text-body-sm tabular-nums font-semibold">{value}</span>
    </li>
  );
}

/**
 * 사고다발지역 근거.
 *
 * 반경 300m를 쓰는 대신 **거리를 항상 함께 적는다** (RPC 주석 참조).
 * 점수의 출처가 500m 격자라 좁게 물으면 근거가 통째로 사라지지만,
 * 거리를 숨긴 채 넓히면 그건 과장이다. 188m는 188m라고 적는다.
 */
/**
 * 한 번에 펼쳐 보여줄 최대 건수.
 *
 * 300m 반경이라 도심 구간에서는 20건이 넘게 잡힌다(수정로111번길 20곳).
 * 전부 펼치면 아래의 어린이보호구역·보행환경이 화면 밖으로 밀려나
 * "근거 목록"이 아니라 "사고 목록"이 된다. 가까운 순으로 자르되
 * **전체 건수는 제목에 그대로 남긴다** — 숫자를 줄이면 그건 축소다.
 */
const MAX_ACCIDENT_ROWS = 5;

export function AccidentEvidence({ items }: { items: AccidentRecord[] }) {
  if (items.length === 0) return null;

  const shown = items.slice(0, MAX_ACCIDENT_ROWS);
  const rest = items.length - shown.length;

  return (
    <Section title={`인근 사고다발지역 ${items.length}곳`} source="도로교통공단">
      <ul className="flex flex-col gap-2">
        {shown.map((a, i) => {
          const label = ACCIDENT_CATEGORY[a.category] ?? "사고다발지역";
          return (
            <li
              key={`${a.spot_nm ?? "spot"}-${a.year}-${i}`}
              className="rounded-[8px] p-2.5"
              style={{ backgroundColor: "var(--muted)" }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-body-sm font-semibold truncate">
                    {a.spot_nm ?? "지점명 미상"}
                  </p>
                  <p className="text-[12px] mt-0.5" style={{ color: "var(--muted-foreground)" }}>
                    {a.year}년 지정 · {label}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  {/* 구간이 실제로 관통하는지, 떨어져 있는지를 먼저 보여준다. */}
                  <span
                    className="text-[12px] tabular-nums"
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    {a.dist_m <= 0 ? "구간 통과" : `약 ${a.dist_m}m`}
                  </span>
                  {/* 사망 사고는 다른 수치와 같은 무게로 읽히면 안 된다. */}
                  {a.dth_dnv_cnt > 0 ? <Badge tone="warning">사망 {a.dth_dnv_cnt}명</Badge> : null}
                </div>
              </div>

              <div
                className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12px] tabular-nums"
                style={{ color: "var(--muted-foreground)" }}
              >
                <span>
                  사고 <strong style={{ color: "var(--foreground)" }}>{a.occrrnc_cnt}</strong>건
                </span>
                <span>
                  사상 <strong style={{ color: "var(--foreground)" }}>{a.caslt_cnt}</strong>명
                </span>
                {a.se_dnv_cnt > 0 ? (
                  <span>
                    중상 <strong style={{ color: "var(--foreground)" }}>{a.se_dnv_cnt}</strong>명
                  </span>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {rest > 0 ? (
        <p className="text-[11px]" style={{ color: "var(--muted-foreground)" }}>
          가까운 {MAX_ACCIDENT_ROWS}곳만 표시했습니다. 반경 300m 안에 {rest}곳이 더 있습니다.
        </p>
      ) : null}
    </Section>
  );
}

export function SchoolZoneEvidence({ items }: { items: SchoolZoneRecord[] }) {
  if (items.length === 0) return null;

  return (
    <Section title={`인접 어린이보호구역 ${items.length}곳`} source="공공데이터포털">
      <ul className="flex flex-col gap-2">
        {items.map((z, i) => (
          <li
            key={`${z.facility_name}-${i}`}
            className="rounded-[8px] p-2.5"
            style={{ backgroundColor: "var(--muted)" }}
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-body-sm font-semibold min-w-0 truncate">{z.facility_name}</p>
              <span
                className="text-[12px] tabular-nums shrink-0"
                style={{ color: "var(--muted-foreground)" }}
              >
                약 {z.dist_m}m
              </span>
            </div>
            <div
              className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[12px] tabular-nums"
              style={{ color: "var(--muted-foreground)" }}
            >
              {z.facility_kind ? <span>{z.facility_kind}</span> : null}
              {/* 도로폭은 보차분리 가능성의 대리 지표다 (school_zone 마이그레이션 주석). */}
              {z.road_width_m ? <span>도로폭 {z.road_width_m}m</span> : null}
              {z.cctv_count > 0 ? <span>CCTV {z.cctv_count}대</span> : null}
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/**
 * 실측 집계값.
 *
 * ⚠ `?? 0` 을 쓰지 않는다. RPC는 근거가 없는 항목의 키 자체를 빼고 보낸다 —
 *   OSM 미태깅(측정된 적 없음)과 실측 0(측정했더니 없음)을 구분할 수 없어서다.
 *   기본값을 채우면 "횡단보도 0개"가 실측처럼 읽힌다.
 */
export function FeatureEvidence({ features }: { features: LinkFeatures }) {
  const rows: { label: string; value: string }[] = [];

  if (features.sidewalk_provision_ratio !== undefined) {
    rows.push({
      label: "보행로 확보 비율",
      value: `${Math.round(features.sidewalk_provision_ratio * 100)}%`,
    });
  }
  if (features.mean_slope_pct !== undefined) {
    rows.push({ label: "평균 경사도", value: `${features.mean_slope_pct}%` });
  }
  if (features.crossing_count !== undefined) {
    const signal = features.signal_count ?? 0;
    rows.push({
      label: "횡단보도",
      value:
        signal > 0
          ? `${features.crossing_count}개 (신호 ${signal})`
          : `${features.crossing_count}개`,
    });
  }
  if (features.lamp_count !== undefined) {
    rows.push({ label: "가로등", value: `${features.lamp_count}개` });
  }
  if (features.steps_count !== undefined) {
    rows.push({ label: "계단", value: `${features.steps_count}개` });
  }

  if (rows.length === 0) return null;

  return (
    <Section title="보행 환경 실측값" source="OpenStreetMap · NASA SRTM">
      <ul
        className="divide-y rounded-[8px] px-2.5 py-1"
        style={{ backgroundColor: "var(--muted)", borderColor: "var(--border)" }}
      >
        {rows.map((r) => (
          <Row key={r.label} label={r.label} value={r.value} />
        ))}
      </ul>
      {/*
        정직성 장치: 이 수치는 구간 자체가 아니라 구간이 지나는 분석 격자의
        집계값이다. 구간 실측이라고 읽히면 없는 정밀도를 주장하게 된다.
      */}
      <p className="text-[11px] leading-relaxed" style={{ color: "var(--muted-foreground)" }}>
        이 구간이 지나는 분석 구역의 집계값입니다.
      </p>
    </Section>
  );
}

/** 근거가 하나도 없을 때 침묵하지 않고 이유를 말한다 (§9.4). */
export function EvidenceList({
  accidents,
  schoolZones,
  features,
}: {
  accidents: AccidentRecord[];
  schoolZones: SchoolZoneRecord[];
  features: LinkFeatures;
}) {
  const empty =
    accidents.length === 0 && schoolZones.length === 0 && Object.keys(features).length === 0;

  if (empty) {
    return (
      <p className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
        이 구간에 연결된 공공데이터 원본 기록이 없습니다.
      </p>
    );
  }

  /*
   * 점수는 사고 이력을 근거로 삼았는데 반경 안에 지점이 하나도 안 잡히는 경우.
   * 침묵하면 "사고 이력 27점" 옆이 그냥 비어 보인다. 왜 비었는지 말한다.
   */
  const spots = features.accident_spots;
  const accidentGap = accidents.length === 0 && spots !== undefined && spots > 0;

  return (
    <div className="flex flex-col gap-4">
      <AccidentEvidence items={accidents} />

      {accidentGap ? (
        <p
          className="rounded-[8px] p-2.5 text-[12px] leading-relaxed"
          style={{ backgroundColor: "var(--muted)", color: "var(--muted-foreground)" }}
        >
          이 구간이 속한 분석 구역에 사고다발지점 {spots}곳이 있으나, 구간에서 300m 안에는 없습니다.
          사고 이력 점수는 구역 단위로 산출됩니다.
        </p>
      ) : null}

      <SchoolZoneEvidence items={schoolZones} />
      <FeatureEvidence features={features} />
    </div>
  );
}
