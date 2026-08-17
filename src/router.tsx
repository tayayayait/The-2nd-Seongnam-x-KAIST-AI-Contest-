import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { RETRY, retryDelay } from "./lib/retry";

export const getRouter = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        // §9.3 — 조회(GET)만 자동 재시도. 800ms → 1600ms → 3200ms (±30% jitter)
        retry: RETRY.attempts - 1,
        retryDelay,
        staleTime: 5 * 60 * 1000,
        refetchOnWindowFocus: false,
      },
      mutations: {
        // §9.3 — POST/제보는 자동 재시도 금지. 중복 생성 위험.
        retry: false,
      },
    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // 링크에 마우스를 올리거나 포커스가 닿으면 미리 로드한다.
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
  });

  return router;
};
