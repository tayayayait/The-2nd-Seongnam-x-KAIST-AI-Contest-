/**
 * 경로의 실제 위험 지점 노출도 — 상세서 §5.2 / §1.3
 *
 * **왜 이 파일이 생겼나 (2026-08-17 진단)**
 *
 * `안전 우선` 경로가 지도에 표시된 사고다발지역을 그대로 통과하는 현상이 있었다.
 * 원인은 코드 오류가 아니라 **라우터와 지도가 서로 다른 데이터를 보고 있었던 것**이다.
 *
 *   지도·위험 패널 (`route-hazards.ts`)  사고다발지역 폴리곤 40m · 어린이보호구역 120m
 *   라우터·채점    (`route-provider.ts`)  risk_score 격자 평균만 — **500m 해상도**
 *
 * 격자 한 칸은 557m × 442m다. 사고다발지역은 반경 수십 m짜리 폴리곤이라 격자
 * 평균에 완전히 희석된다. 실제로 야탑 일대 실측에서 `SN-0713`은 총점 28점
 * (`양호`)인데 그 안에 사고다발지역이 여러 곳 들어 있었다. 라우터가 보는 값은
 * 28점 하나뿐이므로, 그 지점을 피할 이유도 피했는지 확인할 방법도 없었다.
 *
 * 그래서 지도가 쓰는 것과 **같은 원천**으로 경로의 노출도를 재는 함수를 여기 둔다.
 * `route-hazards.ts`는 화면에 무엇을 그릴지를 정하고, 이 파일은 그 값을 경로
 * 선택의 비용으로 환산한다 — 원천이 같으므로 "지도에 6곳이 뜨는데 안전 경로가
 * 그 위를 지난다"는 상태가 구조적으로 생기지 않는다.
 *
 * ⚠ 임계값은 `route-hazards.ts`와 **반드시 같아야 한다.** 표시 기준과 회피 기준이
 *   어긋나면 "지도에는 떴는데 회피 대상이 아니다"라는 설명 불가능한 상태가 된다.
 */
import { distanceToPathM } from "./route-geometry";
import type { LatLng } from "./geo";
import type { AccidentZone, HazardSources, SchoolZone } from "./hazards";

/**
 * 사고다발지역 경계에서 이만큼까지는 "경로가 통과한다"고 본다.
 * `route-hazards.ts`의 `ACCIDENT_NEAR_M`과 같은 값이다.
 */
export const ACCIDENT_EXPOSURE_M = 40;

/** 어린이보호구역은 Point뿐이라 반경으로 판정한다. `SCHOOL_ZONE_NEAR_M`과 같은 값. */
export const SCHOOL_ZONE_EXPOSURE_M = 120;

/**
 * 심각도 환산 — `scripts/ingest/model.mjs`의 `SEVERITY_SE`·`SEVERITY_DEATH`와 같다.
 * 중상 1명 = 사고 2건, 사망 1명 = 사고 10건.
 */
const SEVERITY_SE = 2;
const SEVERITY_DEATH = 10;

/**
 * 벌점이 사실상 포화하는 심각도. 모델의 `SEVERITY_REF`와 같은 400을 쓴다.
 * 같은 눈금을 쓰지 않으면 "격자 점수 5점 개선 vs 사고다발지역 1곳 회피" 중
 * 어느 쪽이 나은지 비교할 수 없다.
 */
const SEVERITY_REF = 400;

/**
 * 사고다발지역으로 **지정되었다는 사실 자체**의 기본 벌점과 상한.
 * 모델의 `accident` 배점(30점)과 같은 눈금이라 `weighted_score`와 더할 수 있다.
 */
const ACCIDENT_BASE_PENALTY = 10;
const ACCIDENT_MAX_PENALTY = 30;

/**
 * 어린이보호구역 1곳의 벌점.
 *
 * 사고다발지역보다 훨씬 낮게 두는 이유: 보호구역은 "여기서 사고가 났다"가 아니라
 * "여기서는 조심해야 한다"는 지정이다. 같은 무게로 세면 학교 옆을 지난다는
 * 이유만으로 사고 11건짜리 교차로보다 나쁜 경로가 된다. 모델의 `school_zone`
 * 배점이 12점인 것과 같은 취지다.
 */
const SCHOOL_ZONE_PENALTY = 4;

export interface ExposedAccident {
  zone: AccidentZone;
  /** 구역 경계까지의 거리(m). 경로가 구역 안을 지나면 0 */
  edgeM: number;
  /** 이 지점 하나가 만드는 벌점 */
  penalty: number;
}

export interface ExposedSchoolZone {
  zone: SchoolZone;
  distM: number;
  penalty: number;
}

export interface HazardExposure {
  accidents: ExposedAccident[];
  schoolZones: ExposedSchoolZone[];
  /** 경계 안쪽까지 들어간 사고다발지역 수 */
  passedThroughCount: number;
  /**
   * 노출 벌점 합. 낮을수록 좋다.
   * `weighted_score`(0~100)와 같은 눈금이라 그대로 더해 비교할 수 있다.
   */
  penalty: number;
  /** 원천 데이터가 없어 판정 자체를 못 한 경우 true — 게이트를 걸면 안 된다 */
  unknown: boolean;
}

export const EMPTY_EXPOSURE: HazardExposure = {
  accidents: [],
  schoolZones: [],
  passedThroughCount: 0,
  penalty: 0,
  unknown: true,
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * 경계에서 멀어질수록 벌점을 줄인다.
 *
 * 계단 함수로 두면 41m와 39m가 전혀 다른 경로로 취급되어, 임계값 언저리에서
 * 경로가 튄다. 선형 감쇠는 "조금 스쳤다"와 "한복판을 지났다"를 구분해 준다.
 */
const proximityWeight = (distM: number, reachM: number) =>
  clamp(1 - Math.max(0, distM) / reachM, 0, 1);

/** 사고다발지역 1곳의 심각도 → 벌점. 모델의 `scoreAccident()`와 같은 로그 스케일. */
function accidentPenalty(zone: AccidentZone, edgeM: number): number {
  const severity =
    zone.occrrnc_cnt + SEVERITY_SE * zone.se_dnv_cnt + SEVERITY_DEATH * zone.dth_dnv_cnt;
  const scale = Math.log1p(Math.max(0, severity)) / Math.log1p(SEVERITY_REF);
  const base = ACCIDENT_BASE_PENALTY + (ACCIDENT_MAX_PENALTY - ACCIDENT_BASE_PENALTY) * scale;
  return base * proximityWeight(edgeM, ACCIDENT_EXPOSURE_M);
}

/**
 * 경로가 실제로 통과·근접하는 위험 지점을 재고, 회피 판단에 쓸 벌점으로 환산한다.
 *
 * 순수 함수다 — 네트워크를 타지 않는다. 원천은 `hazardSourcesQuery`가 미리 받아 둔다.
 *
 * 원천이 아직 없으면(쿼리 로딩 중·실패) `unknown: true`를 돌려준다.
 * **0점과 "모름"을 구분해야 한다.** 둘을 섞으면 데이터가 안 온 것이
 * "위험 지점이 없다"로 둔갑해 회피 게이트가 모든 대안을 통과시킨다.
 */
export function measureHazardExposure(
  path: readonly LatLng[],
  sources: HazardSources | undefined,
): HazardExposure {
  if (!sources || path.length < 2) return EMPTY_EXPOSURE;

  const accidents: ExposedAccident[] = [];
  let penalty = 0;
  let passedThroughCount = 0;

  for (const zone of sources.accidents) {
    // 중심까지의 거리에서 구역 반경을 빼면 "구역 경계까지의 거리"가 된다.
    const toCenter = distanceToPathM(zone.center, path);
    const edgeM = Math.max(0, toCenter - zone.radiusM);
    if (edgeM > ACCIDENT_EXPOSURE_M) continue;

    const p = accidentPenalty(zone, edgeM);
    accidents.push({ zone, edgeM: Math.round(edgeM), penalty: Math.round(p * 10) / 10 });
    penalty += p;
    if (edgeM <= 0) passedThroughCount += 1;
  }

  const schoolZones: ExposedSchoolZone[] = [];
  for (const zone of sources.schoolZones) {
    const d = distanceToPathM(zone.point, path);
    if (d > SCHOOL_ZONE_EXPOSURE_M) continue;

    const p = SCHOOL_ZONE_PENALTY * proximityWeight(d, SCHOOL_ZONE_EXPOSURE_M);
    schoolZones.push({ zone, distM: Math.round(d), penalty: Math.round(p * 10) / 10 });
    penalty += p;
  }

  // 심각한 것부터. 우회 경유지를 만들 때 앞에서부터 쓴다.
  accidents.sort((a, b) => b.penalty - a.penalty);

  return {
    accidents,
    schoolZones,
    passedThroughCount,
    penalty: Math.round(penalty * 10) / 10,
    unknown: false,
  };
}

/** 카드·배너에 쓸 한 줄. 회피 효과를 **수치가 아니라 사실로** 말한다. */
export function describeExposureGain(base: HazardExposure, alt: HazardExposure): string | null {
  if (base.unknown || alt.unknown) return null;

  const avoidedAccidents = base.accidents.length - alt.accidents.length;
  const avoidedSchools = base.schoolZones.length - alt.schoolZones.length;

  const parts: string[] = [];
  if (avoidedAccidents > 0) parts.push(`사고다발지역 ${avoidedAccidents}곳 회피`);
  if (avoidedSchools > 0) parts.push(`어린이보호구역 ${avoidedSchools}곳 회피`);

  // 곳 수는 같아도 구역 한복판 대신 가장자리로 비켜 갈 수 있다.
  if (parts.length === 0 && alt.penalty < base.penalty - 1) {
    parts.push("위험 지점에서 더 멀리 우회");
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}
