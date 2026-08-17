/**
 * 네이버 지도 JS v3 로더 — 상세서 §5.1 / v1.1, §9.3
 *
 * 지연 로드하는 이유(§10.7): 지도 SDK는 수백 KB라 LCP를 직접 갉아먹는다.
 * 지도 화면에 들어갈 때만 받는다.
 *
 * 인증 실패 처리(§9.3)가 이 파일의 핵심이다. 스크립트의 onerror만 보면
 * "네트워크는 성공했지만 키·도메인이 틀린" 경우를 놓친다. 네이버는 그때
 * window.navermap_authFailure를 호출하므로 **스크립트 주입 전에** 등록해야 한다.
 */

import { sortPlacesBySeongnamPriority } from "./seongnam-priority";

export const NAVER_MAP_KEY_ID = import.meta.env["VITE_NAVER_MAP_KEY_ID"] ?? "";

export type MapLoadError = "no-key" | "auth-failed" | "network";

let loader: Promise<typeof naver.maps> | null = null;

declare global {
  interface Window {
    navermap_authFailure?: () => void;
  }
}

/**
 * SDK를 1회만 로드하고 Promise를 캐싱한다.
 * `submodules=geocoder`는 NCP에서 Geocoding/Reverse Geocoding 이용 신청이
 * 되어 있어야 동작한다. 신청이 빠지면 주소 검색이 통째로 실패한다.
 */
export function loadNaverMaps(): Promise<typeof naver.maps> {
  if (loader) return loader;

  loader = new Promise((resolve, reject) => {
    if (typeof window === "undefined") {
      reject(new Error("network" satisfies MapLoadError));
      return;
    }
    if (window.naver?.maps) {
      resolve(window.naver.maps);
      return;
    }
    if (!NAVER_MAP_KEY_ID) {
      reject(new Error("no-key" satisfies MapLoadError));
      return;
    }

    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };

    // 반드시 스크립트보다 먼저 등록한다.
    window.navermap_authFailure = () => {
      finish(() => reject(new Error("auth-failed" satisfies MapLoadError)));
    };

    const script = document.createElement("script");
    script.async = true;
    script.src =
      `https://oapi.map.naver.com/openapi/v3/maps.js` +
      `?ncpKeyId=${encodeURIComponent(NAVER_MAP_KEY_ID)}&submodules=geocoder`;

    script.onload = () => {
      // 인증 실패는 onload 직후에 비동기로 통보되기도 한다. 한 틱 기다린다.
      window.setTimeout(() => {
        if (window.naver?.maps) finish(() => resolve(window.naver.maps));
        else finish(() => reject(new Error("auth-failed" satisfies MapLoadError)));
      }, 0);
    };
    script.onerror = () => finish(() => reject(new Error("network" satisfies MapLoadError)));

    document.head.appendChild(script);
  });

  // 실패한 Promise를 캐싱해두면 재시도가 영원히 막힌다.
  loader.catch(() => {
    loader = null;
  });

  return loader;
}

/**
 * 줌 환산 (§3.1-b) — 카카오 level과 반대 방향이다.
 * 상세서의 level 표기를 네이버 zoom으로 옮길 때만 쓴다.
 */
export const kakaoLevelToNaverZoom = (level: number) => 20 - level;

/**
 * CSS 변수의 계산값을 읽는다 (§10.1).
 *
 * `naver.maps.Polyline`은 색을 SDK 내부에서 직접 그리므로 `var(--accent)` 문자열을
 * 넘길 수 없다. 그렇다고 컴포넌트에 hex를 적으면 §10.1 raw hex 금지를 어기고,
 * 다크 모드에서 `--accent`가 바뀌어도 폴리라인만 옛 색으로 남는다.
 * 토큰을 단일 출처로 유지하면서 SDK에 넘기려면 계산값을 읽어오는 수밖에 없다.
 */
export function readCssVar(name: string, fallback = "slategray"): string {
  if (typeof window === "undefined") return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/** §5.1 확정값 */
export const MAP_DEFAULTS = {
  centerLat: 37.42,
  centerLng: 127.1265,
  /** 시 전역이 한 화면에 들어오는 배율 */
  zoom: 12,
  /**
   * 이 줌 미만(≤13)에서는 도로구간 대신 동(洞) 면으로만 그린다 (LOD 1단계).
   * 줌 12~13에서 수백 개 도로선을 그리면 실타래처럼 엉켜 지도가 가려진다.
   */
  segmentMinZoom: 14,
  /** 이 줌(14~15)에서는 4~5등급 고위험 구간 위주로 표시 (LOD 2단계) */
  majorSegmentZoom: 14,
  /** 이 줌 이상(≥16)에서 골목길 전체 도로 구간과 사고다발 마커까지 그린다 (LOD 3단계) */
  detailMinZoom: 16,
  maxPolygons: 1200,
  maxPolygonsLowEnd: 400,
} as const;

/**
 * 지도 카메라 제한 (Phase 1).
 *
 * ⚠ `SEONGNAM_BOUNDS`(risk.ts)와 **다른 값이다.** 그쪽은 격자 좌표계
 *    (lat 37.375~37.475)이고 이쪽은 실제 시 경계 외접 사각형이다.
 *    격자 범위로 카메라를 묶으면 분당 남부 지도가 아예 안 보인다.
 *
 * 경계보다 0.02° 넉넉하게 잡는다. 딱 맞추면 가장자리 지역을 화면 중앙에
 * 놓을 수 없어 오히려 답답해진다.
 */
export const SEONGNAM_VIEW = {
  bounds: { minLat: 37.31, maxLat: 37.52, minLng: 127.0, maxLng: 127.25 },
  /** 이보다 축소하면 성남시가 화면의 1/4로 줄어 의미가 없다 */
  minZoom: 11,
  maxZoom: 19,
} as const;

/*
 * ⚠ `maps.js`는 본체가 뜨는 즉시 `window.naver.maps`를 채우지만,
 *   `submodules=geocoder`가 주는 `naver.maps.Service`는 **그 뒤에 따로 도착한다.**
 *   그래서 지도 생성 직후(=`idle` 첫 발생 시점)에 호출하면 `Service`가 아직 없고,
 *   예전 구현은 그 자리에서 null/[]을 돌려주고 끝냈다.
 *   증상: 화면 ④ 위치 단계의 주소가 첫 진입에서만 "주소를 찾을 수 없습니다"로 뜨고,
 *        화면 ②의 첫 주소 검색이 조용히 0건이 된다. 네트워크 요청은 아예 나가지 않는다.
 *   그래서 여기서 서브모듈 도착을 기다린다.
 */
const SERVICE_WAIT_MS = 5000;
const SERVICE_POLL_MS = 50;

function waitForService(timeoutMs = SERVICE_WAIT_MS): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.naver?.maps?.Service) return Promise.resolve(true);

  return new Promise((resolve) => {
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      if (window.naver?.maps?.Service) {
        window.clearInterval(timer);
        resolve(true);
      } else if (Date.now() - startedAt > timeoutMs) {
        // 이용 신청이 안 된 경우 서브모듈이 영영 오지 않는다. 무한 대기하지 않는다.
        window.clearInterval(timer);
        resolve(false);
      }
    }, SERVICE_POLL_MS);
  });
}

/** 주소 → 좌표 (§5.2). geocoder 서브모듈이 로드되어 있어야 한다. */
export async function geocode(
  query: string,
): Promise<{ lat: number; lng: number; label: string }[]> {
  if (!(await waitForService())) return [];

  const executeGeocode = (
    q: string,
  ): Promise<{ lat: number; lng: number; label: string; address?: string }[]> => {
    return new Promise((resolve) => {
      if (!window.naver?.maps?.Service) {
        resolve([]);
        return;
      }
      window.naver.maps.Service.geocode({ query: q }, (status, response) => {
        if (status !== window.naver.maps.Service.Status.OK) {
          resolve([]);
          return;
        }
        const items = response.v2?.addresses ?? [];
        resolve(
          items.map((a) => ({
            lat: Number(a.y),
            lng: Number(a.x),
            label: a.roadAddress || a.jibunAddress,
            address: a.jibunAddress || a.roadAddress,
          })),
        );
      });
    });
  };

  const cleanQuery = query.trim();
  const hasSeongnam = /성남|분당|수정구|중원구|판교|위례|야탑|서현|정자|미금|모란/.test(cleanQuery);

  let rawResults = await executeGeocode(cleanQuery);

  // 성남 키워드가 없고 결과에 성남 주소가 적은 경우 "성남시 " + query로 보강
  if (!hasSeongnam && cleanQuery.length >= 2) {
    const seongnamResults = await executeGeocode(`성남시 ${cleanQuery}`);
    rawResults = [...seongnamResults, ...rawResults];
  }

  const prioritized = sortPlacesBySeongnamPriority(rawResults, cleanQuery);
  return prioritized.slice(0, 8);
}

/** 좌표 → 주소 (§5.4 단계 2). 실패 시 null을 돌려 좌표 표시로 폴백한다. */
export async function reverseGeocode(lat: number, lng: number): Promise<string | null> {
  if (!(await waitForService())) return null;

  return new Promise((resolve) => {
    if (!window.naver?.maps?.Service) {
      resolve(null);
      return;
    }
    window.naver.maps.Service.reverseGeocode(
      {
        coords: new window.naver.maps.LatLng(lat, lng),
        orders: [
          window.naver.maps.Service.OrderType.ROAD_ADDR,
          window.naver.maps.Service.OrderType.ADDR,
        ].join(","),
      },
      (status, response) => {
        if (status !== window.naver.maps.Service.Status.OK) {
          resolve(null);
          return;
        }
        resolve(response.v2?.address?.roadAddress || response.v2?.address?.jibunAddress || null);
      },
    );
  });
}
