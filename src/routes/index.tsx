import { createFileRoute, redirect } from "@tanstack/react-router";

/**
 * 지도의 정식 경로는 `/map`이다 (상세서 §5.1, 계획서 §3.6).
 * `/`는 딥링크·공유 URL을 하나로 모으기 위해 리다이렉트만 한다.
 */
export const Route = createFileRoute("/")({
  beforeLoad: () => {
    throw redirect({ to: "/map" });
  },
});
