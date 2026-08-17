// localStorage 키와 안전한 접근 — 상세서 §7.1, §9.6
//
// §9.6: 시크릿 모드 등에서 localStorage 접근이 예외를 던진다.
// 설정 저장은 비핵심이므로 **실패를 사용자에게 알리지 않고** 메모리로 폴백한다.

export const SW_KEYS = {
  theme: "sw:theme",
  textSize: "sw:textsize",
  onboarded: "sw:onboarded",
  legend: "sw:legend",
  recentSearches: "sw:recent-searches",
  routeHistory: "sw:route-history",
} as const;

/** localStorage를 못 쓸 때의 폴백. 새로고침하면 사라지지만 동작은 유지된다. */
const memory = new Map<string, string>();

export function readStore(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

export function writeStore(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    memory.set(key, value);
  }
}

export function readJson<T>(key: string, fallback: T): T {
  const raw = readStore(key);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeJson(key: string, value: unknown): void {
  try {
    writeStore(key, JSON.stringify(value));
  } catch {
    // 직렬화 실패는 무시한다 (비핵심)
  }
}

/** 최근 검색 최대 5개 (§7.4) */
export interface RecentSearch {
  label: string;
  lat: number;
  lng: number;
}

export function pushRecentSearch(item: RecentSearch): RecentSearch[] {
  const prev = readJson<RecentSearch[]>(SW_KEYS.recentSearches, []);
  const next = [item, ...prev.filter((p) => p.label !== item.label)].slice(0, 5);
  writeJson(SW_KEYS.recentSearches, next);
  return next;
}
