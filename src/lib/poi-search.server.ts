/**
 * 네이버 지역검색(POI) 프록시 — 상세서 §5.2 / 계획서 §3.2-a
 *
 * **서버 전용이다.** 지역검색 API는 CORS가 막혀 있고 Client Secret이 필요하므로
 * 브라우저에서 직접 부를 수 없다. 키에 VITE_ 접두어를 붙이지 않는다.
 *
 * ⚠ **이 파일을 `src/lib/server/`로 옮기지 말 것 (계획서 F30).**
 * Vite/Nitro 빌드 프리셋의 `importProtection`이 `**\/server\/**`를 클라이언트 그래프에서
 * 차단한다. `createServerFn`이어도 500이 난다. 자세한 근거는 `tmap.server.ts` 참조.
 *
 * ⚠ 실측으로 문서를 정정한 지점 (계획서 F29)
 * 상세서 §3.2-a와 계획서 §3.2-a는 "응답 좌표가 KATECH(TM128) 계이므로
 * `naver.maps.TransCoord.fromTM128ToLatLng()`으로 변환한다"고 적고 있으나 **틀렸다.**
 * 2026-08-16 실호출 결과 `mapx`/`mapy`는 **WGS84 × 10⁷ 정수**다.
 *
 *     성남시청 → mapx "1271267772" / mapy "374200267"
 *              → 127.1267772 / 37.4200267  (실좌표 127.1265 / 37.4200 과 일치)
 *
 * TM128로 간주하고 변환하면 좌표가 한반도 밖으로 날아간다. 그래서 변환을
 * 클라이언트로 미루지 않고 여기서 끝낸다 — 잘못 쓸 여지를 남기지 않는다.
 */
import { createServerFn } from "@tanstack/react-start";
import { sortPlacesBySeongnamPriority } from "./seongnam-priority";

export interface PoiItem {
  /** 상호·건물명. HTML 태그를 제거한 순수 텍스트 */
  label: string;
  /** 도로명 주소 (없으면 지번) */
  address: string;
  lat: number;
  lng: number;
}

interface RawItem {
  title?: string;
  address?: string;
  roadAddress?: string;
  mapx?: string;
  mapy?: string;
}

const ENDPOINT = "https://openapi.naver.com/v1/search/local.json";

/** 검색어 강조용 `<b>` 태그와 HTML 엔티티가 섞여 온다. 표시 전에 제거한다. */
function stripTags(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

/** WGS84 × 10⁷ 정수 → 도(度). 파싱 실패는 null로 걸러낸다. */
function toDegrees(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return n / 1e7;
}

async function fetchNaverLocal(
  query: string,
  id: string,
  secret: string,
  display = 15,
): Promise<PoiItem[]> {
  try {
    const res = await fetch(`${ENDPOINT}?query=${encodeURIComponent(query)}&display=${display}`, {
      headers: { "X-Naver-Client-Id": id, "X-Naver-Client-Secret": secret },
    });
    if (!res.ok) return [];

    const body = (await res.json()) as { items?: RawItem[] };
    const items: PoiItem[] = [];

    for (const raw of body.items ?? []) {
      const lat = toDegrees(raw.mapy);
      const lng = toDegrees(raw.mapx);
      if (lat === null || lng === null) continue;
      items.push({
        label: stripTags(raw.title ?? ""),
        address: raw.roadAddress || raw.address || "",
        lat,
        lng,
      });
    }
    return items;
  } catch {
    return [];
  }
}

export const searchPoi = createServerFn({ method: "POST" })
  .inputValidator((input: { query: string }) => input)
  .handler(async ({ data }): Promise<PoiItem[]> => {
    const id = process.env["NAVER_SEARCH_CLIENT_ID"];
    const secret = process.env["NAVER_SEARCH_CLIENT_SECRET"];
    // 키가 없으면 주소 검색(geocode)만으로 동작한다. 화면을 깨뜨리지 않는다.
    if (!id || !secret) return [];

    const query = data.query.trim();
    if (query.length < 2) return [];

    try {
      // 검색어에 성남 관련 키워드가 이미 있는지 확인
      const hasSeongnamKeyword = /성남|분당|수정구|중원구|판교|위례|야탑|서현|정자|미금|모란/.test(
        query,
      );

      let rawResults: PoiItem[] = [];

      if (hasSeongnamKeyword) {
        // 이미 성남 키워드가 포함된 경우 단일 검색
        rawResults = await fetchNaverLocal(query, id, secret, 15);
      } else {
        // 성남 키워드가 없는 일반 검색어(예: "스타벅스", "시청", "도서관")인 경우
        // 성남시 결과를 최우선 확보하기 위해 '성남 ' + query 와 원본 query를 병렬 검색
        const [seongnamSpecific, general] = await Promise.all([
          fetchNaverLocal(`성남 ${query}`, id, secret, 15),
          fetchNaverLocal(query, id, secret, 10),
        ]);
        rawResults = [...seongnamSpecific, ...general];
      }

      // 성남시 우선순위 점수에 따라 정렬 및 중복 제거
      const prioritized = sortPlacesBySeongnamPriority(rawResults, query);

      return prioritized.slice(0, 10);
    } catch {
      // §9.3 — 자동완성 실패는 화면 전체의 실패가 아니다. 호출부가 주소 검색으로 이어간다.
      return [];
    }
  });
