// 공간 유틸 — 상세서 §5.1, §5.4, §9.2, §9.7
//
// 격자 좌표계는 시드 마이그레이션과 반드시 일치해야 한다:
//   min_lat = 37.375 + i*0.005,  min_lng = 127.060 + j*0.005
//   cell_id = 'SN-' || lpad(i,2,'0') || lpad(j,2,'0')

import { SEONGNAM_BOUNDS, SEONGNAM_CENTER } from "./risk";

export interface LatLng {
  lat: number;
  lng: number;
}

export const GRID_STEP = 0.005;
export const GRID_ORIGIN = { lat: 37.375, lng: 127.06 } as const;

/**
 * 성남시 조회 **사각 범위** 안인지.
 *
 * ⚠ 이 사각형은 실제 시 경계가 아니다. 역지오코딩으로 480격자를 전수 확인한 결과
 *    70개(서초구 43·강남구 24·송파구 3)가 서울에 걸쳐 있었다.
 *    따라서 이 함수는 **값싼 1차 필터**로만 쓴다.
 *
 * §5.4 제보 차단·§9.2 경계 밖 배너처럼 사용자에게 단정적으로 알리는 판정에는
 * `isServiceArea()`를 써서 실제 격자 존재 여부로 확인한다.
 */
export function isInBoundingBox({ lat, lng }: LatLng): boolean {
  const b = SEONGNAM_BOUNDS;
  return lat >= b.minLat && lat <= b.maxLat && lng >= b.minLng && lng <= b.maxLng;
}

/**
 * 실제 서비스 범위 판정 (§5.4, §9.2).
 * 격자 목록에 해당 좌표의 셀이 존재해야 성남시로 인정한다.
 * 사각 범위만 믿으면 서울 강남·서초 좌표가 통과한다.
 */
export function isServiceArea(point: LatLng, knownCellIds: ReadonlySet<string>): boolean {
  if (!isInBoundingBox(point)) return false;
  const id = cellIdAt(point);
  return id !== null && knownCellIds.has(id);
}

/** 좌표 → 격자 ID. 사각 범위 밖이면 null. */
export function cellIdAt({ lat, lng }: LatLng): string | null {
  if (!isInBoundingBox({ lat, lng })) return null;
  const i = Math.floor((lat - GRID_ORIGIN.lat) / GRID_STEP);
  const j = Math.floor((lng - GRID_ORIGIN.lng) / GRID_STEP);
  if (i < 0 || j < 0) return null;
  return `SN-${String(i).padStart(2, "0")}${String(j).padStart(2, "0")}`;
}

/** 점이 다각형(ring: [lat, lng][]) 내부에 있는지 판정 (Ray-Casting 알고리즘) */
export function isPointInPolygon(point: LatLng, ring: readonly [number, number][]): boolean {
  if (!ring || ring.length < 3) return false;
  const { lat, lng } = point;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ptI = ring[i];
    const ptJ = ring[j];
    if (!ptI || !ptJ) continue;
    const [latI, lngI] = ptI;
    const [latJ, lngJ] = ptJ;
    const intersect =
      lngI > lng !== lngJ > lng && lat < ((latJ - latI) * (lng - lngI)) / (lngJ - lngI) + latI;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * 도로 링크가 특정 동의 폴리곤 경계 내에 포함되는지 판정
 * 1) 링크 좌표 중 하나라도 동 폴리곤 내부에 있거나
 * 2) 링크 시작·끝점의 중간점이 동 폴리곤 내부에 있는 경우 true
 */
export function isLinkInDong(
  linkPath: readonly LatLng[],
  dongRing: readonly [number, number][],
): boolean {
  if (!linkPath || linkPath.length === 0 || !dongRing || dongRing.length < 3) return false;

  for (const pt of linkPath) {
    if (isPointInPolygon(pt, dongRing)) return true;
  }

  if (linkPath.length >= 2) {
    const start = linkPath[0];
    const end = linkPath[linkPath.length - 1];
    if (start && end) {
      const mid = { lat: (start.lat + end.lat) / 2, lng: (start.lng + end.lng) / 2 };
      if (isPointInPolygon(mid, dongRing)) return true;
    }
  }

  return false;
}

/**
 * 동 폴리곤 경계가 로드되지 않았을 때, 격자 목록의 바운딩 박스를 기준으로
 * 도로 링크가 해당 동에 속하는지 판정 (보조/폴백)
 */
export function isLinkInDongCells(
  linkPath: readonly LatLng[],
  dongCells: readonly { min_lat: number; max_lat: number; min_lng: number; max_lng: number }[],
): boolean {
  if (!linkPath || linkPath.length === 0 || !dongCells || dongCells.length === 0) return false;

  return linkPath.some((pt) =>
    dongCells.some(
      (c) =>
        pt.lat >= c.min_lat && pt.lat <= c.max_lat && pt.lng >= c.min_lng && pt.lng <= c.max_lng,
    ),
  );
}

const EARTH_R = 6_371_000;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** 두 좌표 사이 거리(m). §9.7의 "출발지=도착지 100m 이내" 판정에 쓴다. */
export function distanceM(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** LineString 전체 길이(m) */
export function pathLengthM(points: readonly LatLng[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    if (prev && curr) total += distanceM(prev, curr);
  }
  return total;
}

/** route_risk() RPC에 넘길 WGS84 LineString GeoJSON */
export function toLineString(points: readonly LatLng[]): {
  type: "LineString";
  coordinates: [number, number][];
} {
  return {
    type: "LineString",
    coordinates: points.map((p) => [p.lng, p.lat]),
  };
}

export type GeoErrorKind = "denied" | "timeout" | "unsupported" | "insecure";

export interface GeoResult {
  ok: boolean;
  coords?: LatLng;
  kind?: GeoErrorKind;
}

/**
 * 현재 위치 조회 (§9.2)
 * 타임아웃 8초. 실패해도 예외를 던지지 않고 종류를 돌려준다 —
 * 호출부가 §9.2 표의 문구를 선택해야 하기 때문이다.
 *
 * **좌표는 절대 영속 저장하지 않는다** (§7.1 geo.current: 메모리만).
 */
export function getCurrentPosition(timeoutMs = 8000): Promise<GeoResult> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve({ ok: false, kind: "unsupported" });
      return;
    }
    // HTTPS가 아니면 브라우저가 API 자체를 막는다 → 위치 버튼을 숨겨야 한다.
    if (
      typeof window !== "undefined" &&
      window.location.protocol !== "https:" &&
      window.location.hostname !== "localhost"
    ) {
      resolve({ ok: false, kind: "insecure" });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({ ok: true, coords: { lat: pos.coords.latitude, lng: pos.coords.longitude } }),
      (err) =>
        resolve({
          ok: false,
          kind: err.code === err.PERMISSION_DENIED ? "denied" : "timeout",
        }),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 },
    );
  });
}

/** 위치를 못 얻었을 때의 기준점 — 성남시청 (§9.2) */
export const FALLBACK_CENTER: LatLng = SEONGNAM_CENTER;

// ── EXIF GPS 추출 (§5.4 단계 2) ─────────────────────────────────────────
//
// 제보 사진에 촬영 위치가 박혀 있으면 그것이 가장 정확한 초기값이다
// (촬영 시점의 좌표이므로 "지금 내 위치"보다 낫다).
//
// 라이브러리를 쓰지 않는 이유: 필요한 것은 GPS IFD의 태그 4개뿐인데
// 범용 EXIF 파서는 수십 KB짜리 의존성이다. 그만한 값을 하지 않는다.
//
// ⚠ 이 좌표는 **초기값 제안일 뿐이다.** 사용자가 지도를 움직여 확정하며,
//    성남시 밖이면 `isServiceArea()`가 진행을 막는다 (§5.4).

/** EXIF는 파일 앞부분에 있다. 12MB 사진 전체를 읽을 이유가 없다. */
const EXIF_SCAN_BYTES = 256 * 1024;

/** IFD 엔트리 1개 = tag(2) + type(2) + count(4) + value/offset(4) */
const IFD_ENTRY_BYTES = 12;

interface IfdEntry {
  type: number;
  count: number;
  /** 엔트리의 value/offset 필드가 있는 절대 위치 */
  valueAt: number;
}

/** IFD 하나를 읽어 태그 번호 → 엔트리로 만든다. */
function readIfd(view: DataView, ifdAt: number, le: boolean): Map<number, IfdEntry> {
  const entries = new Map<number, IfdEntry>();
  if (ifdAt + 2 > view.byteLength) return entries;

  const count = view.getUint16(ifdAt, le);
  for (let i = 0; i < count; i += 1) {
    const at = ifdAt + 2 + i * IFD_ENTRY_BYTES;
    if (at + IFD_ENTRY_BYTES > view.byteLength) break;
    entries.set(view.getUint16(at, le), {
      type: view.getUint16(at + 2, le),
      count: view.getUint32(at + 4, le),
      valueAt: at + 8,
    });
  }
  return entries;
}

/** RATIONAL(type 5) 3개 = 도·분·초. 십진 도로 환산한다. */
function readDms(view: DataView, tiff: number, entry: IfdEntry, le: boolean): number | null {
  if (entry.type !== 5 || entry.count < 3) return null;
  // 8바이트 × 3 = 24바이트라 4바이트 필드에 들어가지 않는다. 항상 오프셋이다.
  const at = tiff + view.getUint32(entry.valueAt, le);
  if (at + 24 > view.byteLength) return null;

  let deg = 0;
  for (let i = 0; i < 3; i += 1) {
    const numerator = view.getUint32(at + i * 8, le);
    const denominator = view.getUint32(at + i * 8 + 4, le);
    if (denominator === 0) return null;
    deg += numerator / denominator / 60 ** i;
  }
  return deg;
}

/** ASCII(type 2) 1글자 — 'N'/'S'/'E'/'W'. 4바이트 필드에 그대로 들어 있다. */
function readRef(view: DataView, entry: IfdEntry): string | null {
  if (entry.type !== 2 || entry.valueAt >= view.byteLength) return null;
  return String.fromCharCode(view.getUint8(entry.valueAt)).toUpperCase();
}

function readGps(view: DataView, tiff: number): LatLng | null {
  if (tiff + 8 > view.byteLength) return null;

  // TIFF 헤더: 바이트 순서('II'=little / 'MM'=big) + 매직 42 + IFD0 오프셋
  const bom = view.getUint16(tiff);
  if (bom !== 0x4949 && bom !== 0x4d4d) return null;
  const le = bom === 0x4949;
  if (view.getUint16(tiff + 2, le) !== 42) return null;

  const ifd0 = readIfd(view, tiff + view.getUint32(tiff + 4, le), le);
  const gpsPointer = ifd0.get(0x8825);
  if (!gpsPointer) return null;

  const gps = readIfd(view, tiff + view.getUint32(gpsPointer.valueAt, le), le);
  const latEntry = gps.get(0x0002);
  const lngEntry = gps.get(0x0004);
  const latRefEntry = gps.get(0x0001);
  const lngRefEntry = gps.get(0x0003);
  if (!latEntry || !lngEntry || !latRefEntry || !lngRefEntry) return null;

  const lat = readDms(view, tiff, latEntry, le);
  const lng = readDms(view, tiff, lngEntry, le);
  if (lat === null || lng === null) return null;

  const signedLat = readRef(view, latRefEntry) === "S" ? -lat : lat;
  const signedLng = readRef(view, lngRefEntry) === "W" ? -lng : lng;

  // 0,0(기니만)은 GPS 미기록 사진에서 흔한 쓰레기값이다.
  if (signedLat === 0 && signedLng === 0) return null;
  if (Math.abs(signedLat) > 90 || Math.abs(signedLng) > 180) return null;
  return { lat: signedLat, lng: signedLng };
}

/**
 * 사진 EXIF에서 촬영 좌표를 뽑는다. 없으면 `null` (§5.4).
 *
 * **어떤 이유로 실패해도 예외를 던지지 않는다.** 위치는 다음 후보(현재 위치 →
 * 성남시청)로 넘어가면 되는 값이라, 파싱 실패가 제보를 막아서는 안 된다.
 */
export async function extractExifGps(file: File): Promise<LatLng | null> {
  try {
    // JPEG만 EXIF를 가진다. PNG·WebP는 읽을 것이 없다.
    if (file.type !== "image/jpeg") return null;

    const view = new DataView(await file.slice(0, EXIF_SCAN_BYTES).arrayBuffer());
    if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return null; // SOI

    // 마커 세그먼트를 순회하며 APP1(0xFFE1)을 찾는다.
    let at = 2;
    while (at + 4 <= view.byteLength) {
      const marker = view.getUint16(at);
      if ((marker & 0xff00) !== 0xff00) return null; // 마커가 아니면 구조가 깨진 것
      const size = view.getUint16(at + 2);
      if (size < 2) return null;

      if (marker === 0xffe1) {
        const sig = at + 4;
        // "Exif\0\0" — APP1은 XMP도 쓰므로 시그니처를 확인해야 한다.
        if (sig + 6 > view.byteLength || view.getUint32(sig) !== 0x45786966) return null;
        return readGps(view, sig + 6);
      }
      at += 2 + size;
    }
    return null;
  } catch {
    return null;
  }
}
