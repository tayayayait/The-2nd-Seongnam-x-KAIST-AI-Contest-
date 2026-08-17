/**
 * 격자별 경사도 산출 — SRTM 30m 수치표고모델 (OpenTopoData)
 *
 * 급경사는 보행 위험의 실제 요인이고(특히 고령 보행자·우천 시), 성남은
 * 수정구·중원구 구시가지가 산자락에 걸쳐 있어 격자별 편차가 크다.
 * 국토지리정보원 DEM은 API가 아니라 파일 배포라 배치에 걸기 번거롭다.
 * SRTM은 NASA/USGS 공개 자료이고 OpenTopoData가 무료로 서빙한다.
 *
 * 격자마다 3×3=9점을 뽑아 인접 표본 사이 최대 경사(%)를 구한다.
 * 표본 간격이 약 200m이므로 **수십 m 구간의 급경사는 평활화되어 사라진다.**
 * 격자 단위 지표로는 타당하지만 "이 길이 가파른가"를 답하지는 못한다 —
 * 그 해상도는 CCTV·현장 데이터의 몫이다.
 *
 * 공개 인스턴스 제한: 요청당 100좌표, 초당 1회, 일 1,000회.
 * 410격자 × 9점 = 3,690점 → 37회. 여유롭다.
 *
 *   node scripts/ingest/fetch-elevation.mjs
 */
import {
  loadEnv,
  fetchGrid,
  writeRaw,
  sleep,
  M_PER_DEG_LAT,
  M_PER_DEG_LNG,
} from "./lib/common.mjs";

const env = loadEnv();
const grid = await fetchGrid(env);
console.log(`격자 ${grid.length}개 · 표본 ${grid.length * 9}점`);

const ENDPOINT = "https://api.opentopodata.org/v1/srtm30m";
const BATCH = 100;

/** 격자 안에 3×3 표본점을 만든다. 가장자리는 살짝 안쪽으로 넣어 이웃 격자와 겹치지 않게 한다. */
function samplePoints(cell) {
  const pts = [];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const fx = 0.1 + 0.4 * i; // 0.1, 0.5, 0.9
      const fy = 0.1 + 0.4 * j;
      pts.push({
        lat: cell.min_lat + (cell.max_lat - cell.min_lat) * fy,
        lng: cell.min_lng + (cell.max_lng - cell.min_lng) * fx,
      });
    }
  }
  return pts;
}

const allPoints = [];
for (const cell of grid) {
  for (const [idx, p] of samplePoints(cell).entries()) {
    allPoints.push({ cell_id: cell.cell_id, idx, ...p });
  }
}

const elevations = new Map();
let failed = 0;

for (let i = 0; i < allPoints.length; i += BATCH) {
  const chunk = allPoints.slice(i, i + BATCH);
  const locations = chunk.map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).join("|");

  let ok = false;
  for (let attempt = 0; attempt < 4 && !ok; attempt++) {
    try {
      const res = await fetch(`${ENDPOINT}?locations=${locations}`, {
        signal: AbortSignal.timeout(60000),
      });
      if (res.status === 429) {
        await sleep(5000);
        continue;
      }
      const body = await res.json();
      if (body.status !== "OK") throw new Error(body.error ?? body.status);
      body.results.forEach((r, k) => {
        const p = chunk[k];
        if (r.elevation !== null) elevations.set(`${p.cell_id}:${p.idx}`, Number(r.elevation));
      });
      ok = true;
    } catch (e) {
      if (attempt === 3) {
        failed += chunk.length;
        console.log(`  ⚠ 배치 실패: ${String(e.message).slice(0, 80)}`);
      } else {
        await sleep(3000 * (attempt + 1));
      }
    }
  }

  if ((i / BATCH) % 10 === 0) {
    console.log(`  ${Math.min(i + BATCH, allPoints.length)} / ${allPoints.length}`);
  }
  await sleep(1100); // 초당 1회 제한
}

// ── 격자별 경사도 ───────────────────────────────────────────────────────
// 3×3 격자 인덱스: idx = i*3 + j (i는 경도 방향, j는 위도 방향)
const dxM = (grid[0].max_lng - grid[0].min_lng) * 0.4 * M_PER_DEG_LNG;
const dyM = (grid[0].max_lat - grid[0].min_lat) * 0.4 * M_PER_DEG_LAT;

const cells = grid.map((cell) => {
  const e = [];
  for (let k = 0; k < 9; k++) e.push(elevations.get(`${cell.cell_id}:${k}`) ?? null);
  const known = e.filter((v) => v !== null);

  if (known.length < 6) {
    return {
      cell_id: cell.cell_id,
      samples: known.length,
      elevations: e,
      mean_slope_pct: null,
      max_slope_pct: null,
      relief_m: null,
    };
  }

  // 인접 표본쌍의 경사를 모두 모은다.
  const pairs = [];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const here = e[i * 3 + j];
      if (here === null) continue;
      if (i < 2 && e[(i + 1) * 3 + j] !== null) {
        pairs.push(Math.abs(e[(i + 1) * 3 + j] - here) / dxM);
      }
      if (j < 2 && e[i * 3 + (j + 1)] !== null) {
        pairs.push(Math.abs(e[i * 3 + (j + 1)] - here) / dyM);
      }
    }
  }

  /**
   * 점수에는 **평균**을 쓴다. 최댓값을 쓰면 격자 귀퉁이에 산자락이 조금만
   * 걸려도 급경사로 잡히는데, 정작 사람이 걷는 도로는 평지인 경우가 많다.
   * (최댓값 기준 중앙값이 19.8%로 나와 도시부 실제 지형과 맞지 않았다.)
   * 최댓값은 참고용으로 함께 남긴다.
   */
  const mean = pairs.reduce((a, b) => a + b, 0) / pairs.length;

  return {
    cell_id: cell.cell_id,
    samples: known.length,
    elevations: e, // 원표고 보존 — 산식을 바꿔도 재수집 없이 다시 계산한다
    mean_slope_pct: Math.round(mean * 1000) / 10,
    max_slope_pct: Math.round(Math.max(...pairs) * 1000) / 10,
    relief_m: Math.max(...known) - Math.min(...known),
    mean_elev_m: Math.round(known.reduce((a, b) => a + b, 0) / known.length),
  };
});

const measured = cells.filter((c) => c.mean_slope_pct !== null);
const q = (arr, p) => arr[Math.floor(arr.length * p)] ?? null;
const meanSlopes = measured.map((c) => c.mean_slope_pct).sort((a, b) => a - b);
const maxSlopes = measured.map((c) => c.max_slope_pct).sort((a, b) => a - b);
const stats = {
  측정된_격자: `${measured.length} / ${cells.length}`,
  실패_표본: failed,
  평균경사_중앙값_pct: q(meanSlopes, 0.5),
  평균경사_90분위_pct: q(meanSlopes, 0.9),
  평균경사_최대_pct: meanSlopes.at(-1) ?? null,
  최대경사_중앙값_pct: q(maxSlopes, 0.5),
};

const path = writeRaw("elevation.json", {
  source: "NASA/USGS SRTM 30m (SRTMGL1) via OpenTopoData",
  endpoint: ENDPOINT,
  note: "격자당 3×3 표본, 인접 표본(약 200m) 간 최대 경사",
  stats,
  cells,
});

console.log(`\n저장: ${path}`);
console.log(JSON.stringify(stats, null, 1));
