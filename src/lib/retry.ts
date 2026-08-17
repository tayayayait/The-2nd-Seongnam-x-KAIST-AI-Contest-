// 재시도 정책 — 상세서 §9.3
//
// 핵심 규칙 두 가지:
//   1. GET/조회만 자동 재시도한다. POST/제보는 자동 재시도 금지(중복 생성 위험).
//   2. 자동 재시도 중에는 스켈레톤을 유지하고, 전부 실패한 뒤에만 ErrorState를 노출한다.

export const RETRY = {
  attempts: 3,
  baseMs: 800,
  factor: 2,
  jitter: 0.3,
} as const;

/**
 * 지수 백오프 + 지터. 800ms → 1600ms → 3200ms (각 ±30%).
 * 지터가 없으면 여러 클라이언트가 동시에 재시도해 서버를 다시 밀어붙인다.
 *
 * @param attemptIndex 0부터 시작하는 재시도 회차
 */
export function retryDelay(attemptIndex: number): number {
  const base = RETRY.baseMs * Math.pow(RETRY.factor, attemptIndex);
  const spread = base * RETRY.jitter;
  return Math.round(base + (Math.random() * 2 - 1) * spread);
}

/** HTTP 상태코드로 재시도 가능 여부를 판정한다 (§9.3 표). */
export function isRetryableStatus(status: number | undefined): boolean {
  if (status === undefined) return true; // 네트워크 오류 — 재시도 가치 있음
  if (status === 429) return true;
  if (status >= 500) return true;
  return false; // 4xx는 재시도해도 같은 결과
}
