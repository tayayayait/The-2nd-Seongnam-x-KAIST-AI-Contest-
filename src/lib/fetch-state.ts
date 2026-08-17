// 데이터 페칭 상태 — 상세서 §7.2
//
// 핵심 규칙: `empty`와 `error`를 같은 화면으로 처리하지 않는다.
// 사용자가 취할 행동이 완전히 다르기 때문이다.
//   empty → "무엇을 할 수 있는지" 액션 제시 (§4.10 EmptyState)
//   error → "왜 실패했고 재시도 가능한지" (§9.1 ErrorState)

import type { UseQueryResult } from "@tanstack/react-query";
import { isRetryableStatus } from "./retry";

export interface AppError {
  message: string;
  status?: number | undefined;
  cause?: unknown;
}

export type FetchState<T> =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "success"; data: T; fetchedAt: number }
  | { status: "empty" }
  | { status: "error"; error: AppError; retryable: boolean };

/** 응답이 "결과 0건"인지 판정한다. 배열이면 길이, 그 외에는 null 여부. */
function isEmpty(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/** Supabase/PostgREST 오류 객체에서 HTTP 상태를 최대한 끌어낸다. */
function statusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const record = error as Record<string, unknown>;
  const raw = record["status"] ?? record["statusCode"] ?? record["code"];
  const parsed = typeof raw === "string" ? Number(raw) : raw;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * TanStack Query 결과를 §7.2 5상태 모델로 변환한다.
 *
 * @param userMessage 사용자에게 보일 문구. §9.1의 3요소(무슨 일/왜/다음)를
 *                    담은 문장을 호출부에서 넘긴다. 기술 용어 노출 금지(§8.3).
 */
export function toFetchState<T>(
  query: Pick<UseQueryResult<T>, "status" | "data" | "error" | "fetchStatus" | "dataUpdatedAt">,
  userMessage: string,
): FetchState<T> {
  if (query.status === "error") {
    const status = statusOf(query.error);
    return {
      status: "error",
      error: { message: userMessage, status, cause: query.error },
      retryable: isRetryableStatus(status),
    };
  }

  if (query.status === "pending") {
    // 아직 시작조차 하지 않은 쿼리는 아무것도 렌더하지 않는다 (§7.2 idle).
    return query.fetchStatus === "idle" ? { status: "idle" } : { status: "loading" };
  }

  if (isEmpty(query.data)) return { status: "empty" };

  return {
    status: "success",
    data: query.data as T,
    fetchedAt: query.dataUpdatedAt,
  };
}

/** 상대 시간 표기 (§8.3) — 1시간 내 `N분 전`, 24시간 내 `N시간 전`, 이후 `MM월 DD일`. */
export function relativeTime(iso: string | number | Date, now = new Date()): string {
  const then = iso instanceof Date ? iso : new Date(iso);
  const diffMs = now.getTime() - then.getTime();
  const minutes = Math.floor(diffMs / 60_000);

  if (minutes < 1) return "방금 전";
  if (minutes < 60) return `${minutes}분 전`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;

  return `${then.getMonth() + 1}월 ${then.getDate()}일`;
}
