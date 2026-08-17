/**
 * 오프라인 배너 — 상세서 §9.3
 *
 * 규칙 세 가지:
 *   1. 연결이 끊기면 **상단 고정 배너**(warning)로 알린다
 *   2. 복귀하면 **자동으로 다시 조회**한다 — 사용자가 새로고침하게 두지 않는다
 *   3. 끊긴 동안에도 마지막으로 받아온 값은 그대로 두되, **언제 받은 것인지 밝힌다**
 *
 * 3번이 이 배너의 핵심이다. 오프라인에서 화면을 비워 버리면 이미 받아둔
 * 정보까지 잃는다. 반대로 아무 표시 없이 옛 값을 보여주면 지금 것으로 오해한다.
 * 그래서 값은 남기고 `마지막 업데이트 N분 전`을 함께 적는다.
 */
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { WarningIcon } from "./icons";

/** 캐시에 남은 가장 최근 성공 시각을 찾는다. 없으면 null. */
function latestFetchAt(queryClient: ReturnType<typeof useQueryClient>): number | null {
  let newest: number | null = null;
  for (const query of queryClient.getQueryCache().getAll()) {
    const at = query.state.dataUpdatedAt;
    if (at > 0 && (newest === null || at > newest)) newest = at;
  }
  return newest;
}

/** §8.3 시간 표현 — 1시간 내 `N분 전`, 그 뒤는 `N시간 전`. */
function agoLabel(timestamp: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60_000));
  if (minutes < 1) return "방금";
  if (minutes < 60) return `${minutes}분 전`;
  return `${Math.floor(minutes / 60)}시간 전`;
}

export function OfflineBanner() {
  /*
   * SSR에는 navigator가 없다. 서버에서 `온라인`으로 렌더하고 마운트 후 실제
   * 상태를 반영한다 — 초기값을 offline으로 두면 하이드레이션이 어긋난다.
   */
  const [offline, setOffline] = useState(false);
  const [lastUpdate, setLastUpdate] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const queryClient = useQueryClient();

  useEffect(() => {
    setOffline(!navigator.onLine);

    function goOffline() {
      setOffline(true);
      setLastUpdate(latestFetchAt(queryClient));
      setNow(Date.now());
    }

    function goOnline() {
      setOffline(false);
      // §9.3 — 복귀 즉시 자동 재조회. 실패한 쿼리도 포함한다.
      void queryClient.refetchQueries({ type: "active" });
    }

    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, [queryClient]);

  // 끊겨 있는 동안만 경과 시간을 갱신한다. 온라인일 때 도는 타이머는 낭비다.
  useEffect(() => {
    if (!offline) return;
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [offline]);

  if (!offline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="text-body-sm flex items-center justify-center gap-2 px-4 py-2"
      style={{
        backgroundColor: "var(--badge-warning-bg)",
        color: "var(--badge-warning-fg)",
      }}
    >
      <WarningIcon size={16} aria-hidden="true" className="shrink-0" />
      <span>
        오프라인입니다. 연결되면 자동으로 새로고침됩니다.
        {lastUpdate !== null ? ` 마지막 업데이트 ${agoLabel(lastUpdate, now)}.` : ""}
      </span>
    </div>
  );
}
