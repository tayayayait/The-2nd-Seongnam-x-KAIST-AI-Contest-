/**
 * 도로교통공단(KOROAD) 보행자 사고다발지역 수집
 *
 * 엔드포인트는 `opendata.koroad.or.kr`이다. `apis.data.go.kr/B552061`은
 * 폐기됐다(NO_OPENAPI_SERVICE_ERROR). 인증은 `authKey` 쿼리 파라미터이고
 * **ENCODED 키를 URL에 그대로 붙인다** — 재인코딩하면 401이 난다.
 *
 * `guGun`은 법정동코드 5자리가 아니라 **뒤 3자리**다.
 * 41131(수정구)을 그대로 넣으면 NODATA_ERROR가 돌아온다. 131이어야 한다.
 *
 * 응답은 좌표 1점이 아니라 반경 100m `geom_json` 폴리곤이다(계획서 F1).
 * 폴리곤을 그대로 보존해 적재 단계에서 PostGIS 면-교차로 격자에 매핑한다.
 *
 *   node scripts/ingest/fetch-koroad.mjs
 */
import { loadEnv, fetchRetry, writeRaw, sleep } from "./lib/common.mjs";

const env = loadEnv();
const KEY = env.KOROAD_API_KEY_ENCODED;
if (!KEY) {
  console.error("KOROAD_API_KEY_ENCODED 가 .env에 없습니다.");
  process.exit(1);
}

/**
 * 카테고리 4종. `schoolzone_child`는 성남시 해당 건이 0이지만 유지한다 —
 * 다음 연도에 지정되면 코드 수정 없이 잡히게 하기 위해서다.
 */
const CATEGORIES = {
  pedestrian: "data/rest/frequentzone/pedstrians",
  oldman: "data/rest/frequentzone/oldman",
  child: "data/rest/frequentzone/child",
  school_child: "data/rest/frequentzone/schoolzone/child",
};

/** 성남시 3개 구. KOROAD는 시군구코드 뒤 3자리를 받는다. */
const GUGUN = { 수정구: "131", 중원구: "133", 분당구: "135" };

/**
 * 조회 연도. KOROAD는 최근 몇 개년만 유지하며 과거 연도는 빈 응답을 준다.
 * 넓게 훑고 빈 응답은 그냥 버린다 — 어느 해가 살아 있는지 하드코딩하면
 * 내년에 조용히 비어버린다.
 */
const YEARS = [2019, 2020, 2021, 2022, 2023, 2024, 2025];

const records = [];
const misses = [];

for (const [category, path] of Object.entries(CATEGORIES)) {
  for (const year of YEARS) {
    for (const [guName, guCode] of Object.entries(GUGUN)) {
      const url =
        `https://opendata.koroad.or.kr/${path}` +
        `?authKey=${KEY}&searchYearCd=${year}&siDo=41&guGun=${guCode}` +
        `&type=json&numOfRows=500&pageNo=1`;

      let body;
      try {
        body = await (await fetchRetry(url)).json();
      } catch (e) {
        misses.push({ category, year, gu: guName, error: String(e.message).slice(0, 120) });
        continue;
      }

      // resultCode 03 = NODATA_ERROR. 해당 연도에 지정 지점이 없다는 뜻이므로 정상이다.
      if (body.resultCode !== "00") continue;

      for (const it of body.items?.item ?? []) {
        records.push({
          afos_fid: Number(it.afos_fid),
          category,
          year,
          gu: guName,
          bjd_cd: it.bjd_cd,
          spot_cd: it.spot_cd,
          spot_nm: it.spot_nm,
          sido_sgg_nm: it.sido_sgg_nm,
          occrrnc_cnt: Number(it.occrrnc_cnt ?? 0),
          caslt_cnt: Number(it.caslt_cnt ?? 0),
          dth_dnv_cnt: Number(it.dth_dnv_cnt ?? 0),
          se_dnv_cnt: Number(it.se_dnv_cnt ?? 0),
          sl_dnv_cnt: Number(it.sl_dnv_cnt ?? 0),
          lat: Number(it.la_crd),
          lng: Number(it.lo_crd),
          geom_json: it.geom_json,
        });
      }
      await sleep(150);
    }
  }
  console.log(`  ${category} 완료 — 누적 ${records.length}건`);
}

// afos_fid가 기본키다. 같은 지점이 연도별로 다른 fid를 갖는 것은 정상이므로
// 여기서 중복 제거하지 않는다. 연도별 이력이 최근성 가중치의 근거가 된다.
const byId = new Map(records.map((r) => [r.afos_fid, r]));
const unique = [...byId.values()];

const stats = {
  총레코드: unique.length,
  고유지점: new Set(unique.map((r) => `${r.category}:${r.spot_cd}`)).size,
  카테고리별: {},
  연도별: {},
  사고건수합: unique.reduce((s, r) => s + r.occrrnc_cnt, 0),
  사망자합: unique.reduce((s, r) => s + r.dth_dnv_cnt, 0),
};
for (const r of unique) {
  stats.카테고리별[r.category] = (stats.카테고리별[r.category] ?? 0) + 1;
  stats.연도별[r.year] = (stats.연도별[r.year] ?? 0) + 1;
}

const path = writeRaw("koroad-accident.json", {
  source: "도로교통공단(KOROAD) 교통사고분석시스템 사고다발지역 OpenAPI",
  endpoint: "https://opendata.koroad.or.kr/data/rest/frequentzone/*",
  region: "경기도 성남시 (수정구·중원구·분당구)",
  stats,
  misses,
  records: unique,
});

console.log(`\n저장: ${path}`);
console.log(JSON.stringify(stats, null, 1));
if (misses.length) console.log(`⚠ 조회 실패 ${misses.length}건:`, misses.slice(0, 5));
