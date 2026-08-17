/**
 * 공공데이터포털 전국어린이보호구역표준데이터 수집 (성남시 필터)
 *
 * 두 가지가 문서와 다르다.
 *   1) 응답에 `response` 래퍼가 없다. `header`/`body`가 최상위다.
 *   2) 필드가 대문자 스네이크(LATITUDE)가 아니라 **camelCase**(`latitude`,
 *      `prtcareaRw`, `cctvYn`)다 (계획서 F2). 문서대로 파싱하면 전부 null이다.
 *
 * 지역 필터 파라미터(`ctprvnNm`·`signguNm`)는 INVALID_REQUEST_PARAMETER_ERROR로
 * 거부된다. 전국 14,647건을 페이징으로 받아 주소 문자열로 거른다.
 * 1,000건씩 15회면 끝나고 일일 쿼터(10,000회)에 비하면 무시할 수준이다.
 *
 *   node scripts/ingest/fetch-schoolzone.mjs
 */
import { loadEnv, fetchRetry, writeRaw, sleep } from "./lib/common.mjs";

const env = loadEnv();
const KEY = env.DATA_GO_KR_KEY_ENCODED;
if (!KEY) {
  console.error("DATA_GO_KR_KEY_ENCODED 가 .env에 없습니다.");
  process.exit(1);
}

const BASE = "https://api.data.go.kr/openapi/tn_pubr_public_child_prtc_zn_api";
const PAGE_SIZE = 1000;

const seongnam = [];
let nationwide = 0;

for (let page = 1; page <= 30; page++) {
  // serviceKey는 이미 퍼센트 인코딩된 값이다. 재인코딩하면 %가 %25가 되어 깨진다.
  const url = `${BASE}?serviceKey=${KEY}&pageNo=${page}&numOfRows=${PAGE_SIZE}&type=json`;
  const body = await (await fetchRetry(url)).json();

  if (body.header?.resultCode !== "00") {
    throw new Error(`${body.header?.resultCode} ${body.header?.resultMsg}`);
  }
  nationwide = Number(body.body?.totalCount ?? 0);
  const items = body.body?.items?.item ?? [];
  if (items.length === 0) break;

  for (const it of items) {
    const addr = `${it.lnmadr ?? ""} ${it.rdnmadr ?? ""}`;
    if (!addr.includes("성남시")) continue;

    const lat = Number(it.latitude);
    const lng = Number(it.longitude);
    // 좌표가 없으면 격자에 매핑할 수 없다. 버리되 개수는 남긴다.
    if (!(lat > 0 && lng > 0)) continue;

    seongnam.push({
      facility_kind: it.fcltyKnd ?? null,
      facility_name: it.trgetFcltyNm ?? null,
      road_address: it.rdnmadr || null,
      land_address: it.lnmadr || null,
      lat,
      lng,
      // 보호구역 도로폭(m). 좁을수록 보차 분리가 어렵다 — 구현설계서 §5.2 road_width
      road_width_m: Number(it.prtcareaRw) || null,
      has_cctv: it.cctvYn === "Y",
      cctv_count: Number(it.cctvNumber) || 0,
      police_station: it.cmptncPolcsttnNm ?? null,
      reference_date: it.referenceDate ?? null,
      gu: addr.match(/성남시\s*(\S+구)/)?.[1] ?? null,
    });
  }

  if (page * PAGE_SIZE >= nationwide) break;
  await sleep(200);
}

const stats = {
  전국: nationwide,
  성남시: seongnam.length,
  구별: {},
  시설종류별: {},
  도로폭_중앙값: null,
  CCTV있음: seongnam.filter((s) => s.has_cctv).length,
};
for (const s of seongnam) {
  stats.구별[s.gu ?? "미상"] = (stats.구별[s.gu ?? "미상"] ?? 0) + 1;
  stats.시설종류별[s.facility_kind ?? "미상"] =
    (stats.시설종류별[s.facility_kind ?? "미상"] ?? 0) + 1;
}
const widths = seongnam
  .map((s) => s.road_width_m)
  .filter((w) => w > 0)
  .sort((a, b) => a - b);
stats.도로폭_중앙값 = widths.length ? widths[Math.floor(widths.length / 2)] : null;

const path = writeRaw("schoolzone.json", {
  source: "공공데이터포털 전국어린이보호구역표준데이터",
  endpoint: BASE,
  region: "경기도 성남시",
  stats,
  records: seongnam,
});

console.log(`저장: ${path}`);
console.log(JSON.stringify(stats, null, 1));
