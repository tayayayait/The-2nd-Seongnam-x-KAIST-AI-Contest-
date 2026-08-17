import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, useRef, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportAppError } from "../lib/error-reporting";
import { RiskPatternDefs } from "../components/risk";
import { ToastViewport } from "../components/base/toast";
import { SessionProvider } from "../hooks/use-session";
import { AppLayoutProvider, PersistentAppLayout } from "../components/app-shell";

const SITE_NAME = "성남 세이프워크";
const SITE_DESC = "성남시 보행 위험 구간을 확인하고, 더 안전한 도보 경로를 선택하세요.";

/** §8.2 — 첫 Tab에만 노출되는 본문 건너뛰기 링크 */
function SkipLink() {
  return (
    <a
      href="#main"
      className="text-body-sm sr-only rounded-[10px] px-4 py-3 font-semibold focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      style={{
        zIndex: "var(--z-tooltip)",
        backgroundColor: "var(--card)",
        color: "var(--color-fg)",
        border: "2px solid var(--ring)",
      }}
    >
      본문으로 건너뛰기
    </a>
  );
}

/**
 * §8.2 — 라우트가 바뀌면 문서 제목을 갱신하고 첫 <h1>으로 포커스를 옮긴다.
 * SPA 전환에서는 스크린리더가 페이지 변경을 인지하지 못하므로 필수다.
 */
function useRouteAnnounce() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const firstRender = useRef(true);

  useEffect(() => {
    // 최초 진입에는 포커스를 옮기지 않는다.
    //  - 브라우저가 이미 document.title을 읽어 준다
    //  - 하이드레이션 도중 DOM을 건드리면 React가 불일치로 판단한다
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const heading = document.querySelector<HTMLElement>("main h1");
    if (!heading) return;
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: false });
  }, [pathname]);
}

function NotFoundComponent() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center px-4">
      <div className="max-w-md text-center">
        <h1 className="text-h1">페이지를 찾을 수 없습니다</h1>
        <p className="text-body mt-3" style={{ color: "var(--muted-foreground)" }}>
          주소가 바뀌었거나 삭제된 페이지입니다.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="text-body inline-flex min-h-[2.75rem] items-center justify-center rounded-[10px] px-4 font-semibold"
            style={{ backgroundColor: "var(--accent)", color: "var(--on-accent)" }}
          >
            위험지도로 돌아가기
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportAppError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  // §9.1 — ① 무슨 일이 ② 왜 ③ 다음에 무엇을 할지 3요소를 모두 포함한다.
  return (
    <div className="flex min-h-[100dvh] items-center justify-center px-4">
      <div className="max-w-md text-center">
        <h1 className="text-h3">화면을 불러오지 못했습니다</h1>
        <p className="text-body mt-3" style={{ color: "var(--muted-foreground)" }}>
          일시적인 오류가 발생했습니다. 다시 시도해 주세요.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="text-body inline-flex min-h-[2.75rem] items-center justify-center rounded-[10px] px-4 font-semibold"
            style={{ backgroundColor: "var(--accent)", color: "var(--on-accent)" }}
          >
            다시 시도
          </button>
          <a
            href="/"
            className="text-body inline-flex min-h-[2.75rem] items-center justify-center rounded-[10px] px-4 font-semibold"
            style={{
              border: "1px solid var(--border)",
              color: "var(--color-fg)",
            }}
          >
            위험지도로 이동
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      // §3.1 — user-scalable=no / maximum-scale 금지. viewport-fit=cover 필수.
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, viewport-fit=cover",
      },
      { title: SITE_NAME },
      { name: "description", content: SITE_DESC },
      // theme-color는 브라우저 크롬이 읽는 값이라 CSS 변수를 쓸 수 없다.
      // 값은 §2.1 --color-primary와 동일하게 유지한다.
      // eslint-disable-next-line no-restricted-syntax
      { name: "theme-color", content: "#0F172A" },
      { property: "og:title", content: SITE_NAME },
      { property: "og:description", content: SITE_DESC },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "ko_KR" },
      { property: "og:image", content: "/og-image.png" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: SITE_NAME },
      { name: "twitter:description", content: SITE_DESC },
      { name: "twitter:image", content: "/og-image.png" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "icon", href: "/favicon.ico", sizes: "any" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
      { rel: "manifest", href: "/manifest.json" },
      // §10.7 — LCP 개선. 셀프호스팅 가변 폰트를 미리 받는다.
      {
        rel: "preload",
        as: "font",
        type: "font/woff2",
        href: "/fonts/PretendardVariable.woff2",
        crossOrigin: "anonymous",
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

/**
 * 테마·글자크기를 최초 페인트 전에 적용한다.
 * React 하이드레이션을 기다리면 라이트→다크 깜빡임(FOUC)이 발생한다.
 */
const THEME_BOOTSTRAP = `
(function(){try{
  var t=localStorage.getItem('sw:theme');
  if(t==='dark'||t==='light')document.documentElement.dataset.theme=t;
  var s=localStorage.getItem('sw:textsize');
  document.documentElement.dataset.textsize=s==='large'?'large':'normal';
}catch(e){}})();
`;

function RootShell({ children }: { children: ReactNode }) {
  return (
    /*
     * THEME_BOOTSTRAP이 하이드레이션 전에 data-theme / data-textsize를 심는다.
     * 서버 HTML에는 그 속성이 없으므로 React가 불일치로 경고한다 — 의도된 동작이라 억제한다.
     */
    <html lang="ko" suppressHydrationWarning>
      <head>
        <HeadContent />
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP }} />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  useRouteAnnounce();

  return (
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <AppLayoutProvider>
          <SkipLink />
          {/* §2.3 — 위험도 패턴 defs는 전역에서 1회만 선언한다 */}
          <RiskPatternDefs />
          {/* Required: nested routes render here. Persistent layout prevents navbar unmounting */}
          <PersistentAppLayout>
            <Outlet />
          </PersistentAppLayout>
          <ToastViewport />
        </AppLayoutProvider>
      </SessionProvider>
    </QueryClientProvider>
  );
}
