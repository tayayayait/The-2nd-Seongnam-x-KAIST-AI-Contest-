/**
 * 성남시 우선순위 판정 및 정렬 유틸리티 — 안전경로 성남시민 특화 (§5.2)
 *
 * 성남시민을 위한 안전경로 서비스이므로, 출발지·도착지 검색 시
 * 성남시 관내(수정구·중원구·분당구) 주소와 장소(POI)가 최우선으로 노출되도록
 * 판정·점수화·정렬 로직을 제공합니다.
 */
import { distanceM, isInBoundingBox, type LatLng } from "./geo";
import { SEONGNAM_CENTER } from "./risk";

export interface PlaceItem extends LatLng {
  label: string;
  sub?: string | undefined;
  address?: string | undefined;
}

/** 성남시 3개 행정구 목록 */
export const SEONGNAM_DISTRICTS = ["수정구", "중원구", "분당구"] as const;

/** 성남시 대표 랜드마크 및 거점 (출발지·도착지 추천 칩용) */
export const SEONGNAM_LANDMARKS: readonly {
  label: string;
  sub: string;
  lat: number;
  lng: number;
}[] = [
  { label: "성남시청", sub: "경기 성남시 중원구 성남대로 997", lat: 37.42, lng: 127.1265 },
  { label: "판교역 신분당선", sub: "경기 성남시 분당구 판교역로 160", lat: 37.3948, lng: 127.1112 },
  {
    label: "야탑역 수인분당선",
    sub: "경기 성남시 분당구 성남대로 903",
    lat: 37.4113,
    lng: 127.1287,
  },
  {
    label: "모란역 8호선/수인분당선",
    sub: "경기 성남시 중원구 성남대로 1147",
    lat: 37.4321,
    lng: 127.1291,
  },
  {
    label: "서현역 수인분당선",
    sub: "경기 성남시 분당구 황새울로 360번길 42",
    lat: 37.3851,
    lng: 127.1232,
  },
  { label: "정자역 신분당선", sub: "경기 성남시 분당구 성남대로 333", lat: 37.367, lng: 127.1085 },
  { label: "미금역 수인분당선", sub: "경기 성남시 분당구 돌마로 90", lat: 37.3499, lng: 127.1089 },
  {
    label: "성남종합버스터미널",
    sub: "경기 성남시 분당구 성남대로 925번길 16",
    lat: 37.413,
    lng: 127.1274,
  },
  {
    label: "가천대역 수인분당선",
    sub: "경기 성남시 수정구 성남대로 1332",
    lat: 37.4526,
    lng: 127.1272,
  },
  {
    label: "남한산성입구역 8호선",
    sub: "경기 성남시 수정구 산성대로 441",
    lat: 37.4515,
    lng: 127.1598,
  },
] as const;

/**
 * 성남시 내 주요 법정동/행정동 키워드 목록
 * 사용자가 동 이름만 검색하거나 주소에 구 이름이 생략된 경우에도 성남시 여부를 감지합니다.
 */
const SEONGNAM_DONG_KEYWORDS = [
  "분당",
  "판교",
  "수내",
  "정자",
  "서현",
  "이매",
  "야탑",
  "삼평",
  "백현",
  "금곡",
  "구미",
  "운중",
  "대장",
  "동원",
  "궁내",
  "율동",
  "하산운",
  "석운",
  "신흥",
  "태평",
  "수진",
  "단대",
  "산성",
  "양지",
  "복정",
  "창곡",
  "위례",
  "신촌",
  "오야",
  "심곡",
  "고등",
  "상적",
  "둔전",
  "시흥",
  "금토",
  "사송",
  "성남동",
  "금광",
  "은행",
  "상대원",
  "여수",
  "도촌",
  "갈현",
  "하대원",
  "중앙동",
];

/**
 * 텍스트 또는 좌표를 기반으로 해당 장소가 성남시 관내인지 판정합니다.
 */
export function isSeongnamLocation(item: {
  label?: string | undefined;
  address?: string | undefined;
  sub?: string | undefined;
  lat?: number | undefined;
  lng?: number | undefined;
}): boolean {
  const fullText = `${item.label ?? ""} ${item.address ?? ""} ${item.sub ?? ""}`;

  // 1. 명시적으로 "성남" 또는 성남 3개 구 명칭이 들어있는 경우
  if (/성남|수정구|중원구|분당구/.test(fullText)) {
    return true;
  }

  // 2. 성남시 주요 동 및 판교/위례 키워드 매칭
  for (const dong of SEONGNAM_DONG_KEYWORDS) {
    if (fullText.includes(dong)) {
      // 단, 서울 등 타 시도 명칭이 명시적으로 포함되어 있는 경우 배제
      const isOtherRegion = /서울|인천|수원|용인|안양|과천|하남|화성|부천|고양|일산/.test(fullText);
      if (!isOtherRegion) {
        return true;
      }
    }
  }

  // 3. 좌표가 성남시 바운딩 박스 내부인지 확인
  if (item.lat !== undefined && item.lng !== undefined && item.lat !== 0 && item.lng !== 0) {
    if (isInBoundingBox({ lat: item.lat, lng: item.lng })) {
      return true;
    }
  }

  return false;
}

/**
 * 성남시 구 명칭 또는 성남시 뱃지 텍스트를 추출합니다.
 */
export function getSeongnamRegionBadge(item: {
  label?: string | undefined;
  address?: string | undefined;
  sub?: string | undefined;
  lat?: number | undefined;
  lng?: number | undefined;
}): string | null {
  const fullText = `${item.label ?? ""} ${item.address ?? ""} ${item.sub ?? ""}`;

  if (
    fullText.includes("분당구") ||
    fullText.includes("판교") ||
    fullText.includes("서현") ||
    fullText.includes("정자") ||
    fullText.includes("야탑")
  ) {
    return "분당구";
  }
  if (
    fullText.includes("수정구") ||
    fullText.includes("위례") ||
    fullText.includes("가천대") ||
    fullText.includes("태평") ||
    fullText.includes("산성")
  ) {
    return "수정구";
  }
  if (
    fullText.includes("중원구") ||
    fullText.includes("모란") ||
    fullText.includes("상대원") ||
    fullText.includes("성남동")
  ) {
    return "중원구";
  }
  if (isSeongnamLocation(item)) {
    return "성남시";
  }
  return null;
}

/**
 * 검색어 및 성남시 적합도에 따른 가중치 스코어를 계산합니다.
 * 성남시 관내 항목은 높은 기본 점수(+10,000점)를 부여받아 상단에 랭크됩니다.
 */
export function calculateSeongnamScore(item: PlaceItem, query: string): number {
  let score = 0;
  const isSn = isSeongnamLocation(item);
  const q = query.trim().toLowerCase();
  const labelLower = item.label.toLowerCase();
  const addressLower = (item.sub || item.address || "").toLowerCase();

  // 성남시 관내 최우선 가산점
  if (isSn) {
    score += 10000;
  }

  // 검색어 완전 일치
  if (labelLower === q) {
    score += 500;
  } else if (labelLower.startsWith(q)) {
    score += 300;
  } else if (labelLower.includes(q)) {
    score += 150;
  }

  // 주소 내 검색어 매칭
  if (addressLower.includes(q)) {
    score += 50;
  }

  // 성남시 중심점(성남시청)과의 거리 기반 가점 (가까울수록 가점, 최대 100점)
  if (item.lat && item.lng) {
    const distM = distanceM({ lat: item.lat, lng: item.lng }, SEONGNAM_CENTER);
    // 20km 이내일 때 거리 비례 가점
    if (distM < 20000) {
      score += Math.max(0, 100 - Math.floor(distM / 200));
    }
  }

  return score;
}

/**
 * 장소 목록을 성남시 우선순위 스코어에 따라 정렬하고 중복을 제거합니다.
 */
export function sortPlacesBySeongnamPriority<T extends PlaceItem>(
  places: readonly T[],
  query = "",
): T[] {
  // 중복 제거 (라벨 및 좌표 기준)
  const seen = new Set<string>();
  const unique: T[] = [];

  for (const place of places) {
    const latFixed = place.lat ? place.lat.toFixed(4) : "0";
    const lngFixed = place.lng ? place.lng.toFixed(4) : "0";
    const key = `${place.label.trim()}|${latFixed}|${lngFixed}`;

    if (!seen.has(key)) {
      seen.add(key);
      unique.push(place);
    }
  }

  return unique.sort((a, b) => {
    const scoreA = calculateSeongnamScore(a, query);
    const scoreB = calculateSeongnamScore(b, query);
    return scoreB - scoreA;
  });
}
