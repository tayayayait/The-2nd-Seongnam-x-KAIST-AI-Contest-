/**
 * 수집 스크립트 공통 유틸 — 실데이터 파이프라인 (계획서 F1·F2)
 *
 * 이 디렉터리의 스크립트는 **오프라인 배치**다. 앱 런타임에서 부르지 않는다.
 * 이유: 공공데이터 API 키는 서버 전용이고, 호출 쿼터가 하루 단위로 묶여 있어
 * 사용자 요청마다 호출하면 즉시 소진된다. 하루 한 번 돌려 DB에 적재한다.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, "../../..");
export const RAW_DIR = resolve(ROOT, "data/raw");

/** .env를 최소 파싱한다. 의존성을 늘리지 않으려고 직접 읽는다. */
export function loadEnv() {
  const raw = readFileSync(resolve(ROOT, ".env"), "utf8");
  const env = {};
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 실패 시 지수 백오프로 재시도한다.
 *
 * 공공데이터 API는 순간적으로 502/504를 자주 뱉는다. 한 번 실패했다고
 * 배치 전체를 버리면 수천 건을 다시 받아야 하므로 여기서 흡수한다.
 */
export async function fetchRetry(url, options = {}, tries = 4) {
  let lastError;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60000), ...options });
      if (res.ok) return res;
      // 4xx는 재시도해도 같은 답이 온다. 즉시 던진다.
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      }
      lastError = new Error(`HTTP ${res.status}`);
    } catch (e) {
      lastError = e;
      if (String(e.message).startsWith("HTTP 4")) throw e;
    }
    await sleep(1000 * 2 ** i);
  }
  throw lastError;
}

/** 격자 목록을 Supabase에서 받는다. anon 키로 SELECT만 한다. */
export async function fetchGrid(env) {
  const res = await fetchRetry(
    `${env.VITE_SUPABASE_URL}/rest/v1/risk_grid` +
      `?select=cell_id,gu,dong,min_lat,min_lng,max_lat,max_lng,center_lat,center_lng&limit=2000`,
    {
      headers: {
        apikey: env.VITE_SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${env.VITE_SUPABASE_PUBLISHABLE_KEY}`,
      },
    },
  );
  const grid = await res.json();
  if (!Array.isArray(grid) || grid.length === 0) throw new Error("risk_grid가 비어 있습니다.");
  return grid;
}

/**
 * 좌표를 담는 격자를 찾는다.
 *
 * 격자는 경위도 정렬 사각형이므로 선형 탐색으로 충분하다(410개).
 * 경계는 [min, max)로 잡아 인접 격자에 이중 계상되지 않게 한다.
 */
export function makeCellLookup(grid) {
  return (lat, lng) =>
    grid.find((c) => lat >= c.min_lat && lat < c.max_lat && lng >= c.min_lng && lng < c.max_lng) ??
    null;
}

export function writeRaw(name, payload) {
  mkdirSync(RAW_DIR, { recursive: true });
  const path = resolve(RAW_DIR, name);
  writeFileSync(
    path,
    JSON.stringify({ fetchedAt: new Date().toISOString(), ...payload }, null, 1),
    "utf8",
  );
  return path;
}

export function readRaw(name) {
  return JSON.parse(readFileSync(resolve(RAW_DIR, name), "utf8"));
}

export function sqlEscape(s) {
  return String(s).replace(/'/g, "''");
}

/** 위경도 1도의 미터 환산. 성남 위도(37.4°)에서 고정 상수로 충분하다. */
export const M_PER_DEG_LAT = 110_950;
export const M_PER_DEG_LNG = 88_300;

/** 두 점 사이 거리(m). 격자 한 칸 규모에서는 평면 근사로 오차가 무시할 수준이다. */
export function distanceM(aLat, aLng, bLat, bLng) {
  const dy = (aLat - bLat) * M_PER_DEG_LAT;
  const dx = (aLng - bLng) * M_PER_DEG_LNG;
  return Math.hypot(dx, dy);
}

/** LineString 좌표열([[lng,lat],…])의 총 길이(m). */
export function lineLengthM(coords) {
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const [lng1, lat1] = coords[i - 1];
    const [lng2, lat2] = coords[i];
    total += distanceM(lat1, lng1, lat2, lng2);
  }
  return total;
}
