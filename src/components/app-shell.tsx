import { Link, useRouter, useRouterState } from "@tanstack/react-router";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

import {
  ArrowLeftIcon,
  CameraIcon,
  ListIcon,
  MapIcon,
  RouteIcon,
  ShieldIcon,
  UserIcon,
} from "./icons";
import { DISCLAIMER } from "@/lib/risk";
import { useSession } from "@/hooks/use-session";
import { OfflineBanner } from "./offline-banner";

/**
 * 하단 탭 (§5.0) — 최대 5개. 관리자는 여기에 노출하지 않는다.
 * 지도의 정식 경로는 `/map`이며 `/`는 여기로 리다이렉트한다 (§3.6).
 */
const TABS = [
  { to: "/map", label: "위험지도", Icon: MapIcon },
  { to: "/route", label: "안전경로", Icon: RouteIcon },
  { to: "/report", label: "제보", Icon: CameraIcon },
  { to: "/my-reports", label: "내 제보", Icon: ListIcon },
  { to: "/me", label: "내 정보", Icon: UserIcon },
] as const;

/**
 * 라우트별 헤더/탭바 기본값 (전환 시 깜빡임 없이 즉시 반영하기 위한 룩업 테이블)
 */
export const ROUTE_DEFAULTS: Record<string, Partial<AppShellState>> = {
  "/map": { title: "성남 세이프워크", disclaimer: true, tabBar: true, back: false },
  "/route": { title: "안전경로", disclaimer: true, tabBar: true, back: false },
  "/report": { title: "제보하기", disclaimer: false, tabBar: false, back: false },
  "/my-reports": { title: "내 제보", disclaimer: false, tabBar: true, back: false },
  "/me": { title: "내 정보", disclaimer: false, tabBar: true, back: false },
  "/admin": { title: "관리자", disclaimer: false, tabBar: false, back: false },
  "/auth": { title: "로그인", disclaimer: false, tabBar: false, back: true },
};

/**
 * 아이콘 버튼 공통 크기.
 * §4 공통요구: 모바일 최소 48×48, 데스크톱 포인터는 44로 축소 허용.
 */
const ICON_BTN =
  "flex min-h-12 min-w-12 items-center justify-center rounded-[10px] md:min-h-11 md:min-w-11";

function TextSizeToggle() {
  const [large, setLarge] = useState(() => {
    if (typeof document !== "undefined") {
      return document.documentElement.dataset["textsize"] === "large";
    }
    return false;
  });

  useEffect(() => {
    // __root.tsx의 부트스트랩 스크립트가 이미 dataset을 세팅했다. 여기서는 읽기만 한다.
    setLarge(document.documentElement.dataset["textsize"] === "large");
  }, []);

  function toggle() {
    const next = !large;
    setLarge(next);
    document.documentElement.dataset["textsize"] = next ? "large" : "normal";
    try {
      window.localStorage.setItem("sw:textsize", next ? "large" : "normal");
    } catch {
      // §9.6 — 시크릿 모드 등에서 저장 실패. 비핵심이므로 사용자에게 알리지 않는다.
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={large}
      aria-label="큰글씨 모드"
      className={`text-body font-bold transition-colors ${ICON_BTN}`}
      style={{
        transitionDuration: "var(--dur-fast)",
        backgroundColor: large ? "var(--accent)" : "transparent",
        color: large ? "var(--on-accent)" : "var(--color-fg)",
        border: `1px solid ${large ? "var(--accent)" : "var(--border)"}`,
      }}
    >
      가
    </button>
  );
}

export function AppHeader({
  title,
  back = false,
  headerAction,
}: {
  title: string;
  back?: boolean;
  headerAction?: ReactNode;
}) {
  const { isAdmin, user } = useSession();
  const router = useRouter();

  return (
    <header
      className="safe-top sticky top-0 flex min-h-14 items-center gap-2 px-4 md:min-h-16 md:px-6"
      style={{
        zIndex: "var(--z-sticky)",
        backgroundColor: "var(--header-bg)",
        backdropFilter: "blur(12px)",
        borderBottom: "1px solid var(--border)",
      }}
    >
      {back ? (
        <button
          type="button"
          onClick={() => router.history.back()}
          aria-label="이전 화면으로"
          className={ICON_BTN}
        >
          <ArrowLeftIcon size={22} />
        </button>
      ) : (
        <Link to="/map" className="flex items-center gap-2" aria-label="성남 세이프워크 홈">
          <span style={{ color: "var(--accent)" }}>
            <ShieldIcon size={24} />
          </span>
          <span className="text-h4 hidden md:inline">성남 세이프워크</span>
        </Link>
      )}

      {/*
        헤더 제목은 <h1>이 아니다. 페이지의 유일한 <h1>은 <main> 안에 있어야
        라우트 전환 시 포커스 이동(§8.2)과 문서 개요가 어긋나지 않는다.
      */}
      <p className="text-h4 flex-1 truncate text-center md:hidden" aria-hidden="true">
        {title}
      </p>

      <nav
        className="hidden flex-1 items-center justify-center gap-1 md:flex"
        aria-label="주요 화면"
      >
        {TABS.map((tab) => (
          <Link
            key={tab.to}
            to={tab.to}
            className="text-body-sm rounded-[10px] px-3 py-2 font-semibold transition-colors"
            style={{ transitionDuration: "var(--dur-fast)" }}
            activeProps={{
              style: { backgroundColor: "var(--muted)", color: "var(--accent)" },
            }}
          >
            {tab.label}
          </Link>
        ))}
        {isAdmin ? (
          <Link
            to="/admin"
            className="text-body-sm rounded-[10px] px-3 py-2 font-semibold"
            activeProps={{
              style: { backgroundColor: "var(--muted)", color: "var(--accent)" },
            }}
          >
            관리자
          </Link>
        ) : null}
      </nav>

      <div className="flex items-center gap-2">
        {headerAction}
        <TextSizeToggle />
        <Link
          to={user ? "/me" : "/auth"}
          aria-label={user ? "내 정보" : "로그인"}
          className={ICON_BTN}
          style={{ border: "1px solid var(--border)" }}
        >
          <UserIcon size={20} />
        </Link>
      </div>
    </header>
  );
}

export function TabBar() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  return (
    <nav
      className="safe-bottom fixed inset-x-0 bottom-0 flex md:hidden"
      // 헤더 내비게이션과 라벨이 겹치면 스크린리더 랜드마크 목록에서 구분되지 않는다.
      aria-label="하단 탭 메뉴"
      style={{
        zIndex: "var(--z-sticky)",
        backgroundColor: "var(--card)",
        borderTop: "1px solid var(--border)",
      }}
    >
      {TABS.map(({ to, label, Icon }) => {
        const active = pathname === to || pathname.startsWith(`${to}/`);
        return (
          <Link
            key={to}
            to={to}
            className="relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5"
            style={{ color: active ? "var(--accent)" : "var(--muted-foreground)" }}
            aria-current={active ? "page" : undefined}
          >
            {active ? (
              <span
                aria-hidden="true"
                className="absolute inset-x-3 top-0 h-[2px] rounded-full"
                style={{ backgroundColor: "var(--accent)" }}
              />
            ) : null}
            {/* §5.0 — 비활성 regular / 활성 fill. 색상 단독으로 상태를 표현하지 않는다 */}
            <Icon size={24} weight={active ? "fill" : "regular"} aria-hidden="true" />
            <span className="text-caption font-semibold">{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/** 면책 고지 (§1.4) — 위험도 수치가 노출되는 화면 ①②③에서만 렌더한다. */
export function DisclaimerBar() {
  return (
    <p
      className="text-caption px-4 py-2"
      style={{ backgroundColor: "var(--muted)", color: "var(--muted-foreground)" }}
    >
      {DISCLAIMER}
    </p>
  );
}

export interface AppShellState {
  title?: string | undefined;
  disclaimer?: boolean | undefined;
  back?: boolean | undefined;
  tabBar?: boolean | undefined;
  headerAction?: ReactNode | undefined;
}

interface AppShellContextType {
  config: AppShellState;
  setConfig: React.Dispatch<React.SetStateAction<AppShellState>>;
}

const AppShellContext = createContext<AppShellContextType>({
  config: {},
  setConfig: () => {},
});

export function useAppShellContext() {
  return useContext(AppShellContext);
}

export function AppLayoutProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AppShellState>({});

  return (
    <AppShellContext.Provider value={{ config, setConfig }}>{children}</AppShellContext.Provider>
  );
}

export function PersistentAppLayout({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { config } = useAppShellContext();

  // 라우트 경로별 기본값 매칭
  const matchedKey = Object.keys(ROUTE_DEFAULTS).find(
    (k) => pathname === k || pathname.startsWith(`${k}/`),
  );
  const defaultForRoute = matchedKey ? ROUTE_DEFAULTS[matchedKey] : {};

  const effectiveTitle = config.title ?? defaultForRoute?.title ?? "성남 세이프워크";
  const effectiveBack = config.back ?? defaultForRoute?.back ?? false;
  const effectiveDisclaimer = config.disclaimer ?? defaultForRoute?.disclaimer ?? false;
  const effectiveTabBar = config.tabBar ?? defaultForRoute?.tabBar ?? true;
  const effectiveHeaderAction = config.headerAction ?? null;

  return (
    <div
      className="flex min-h-[100dvh] flex-col"
      style={{ paddingBottom: effectiveTabBar ? "3.5rem" : undefined }}
    >
      <AppHeader title={effectiveTitle} back={effectiveBack} headerAction={effectiveHeaderAction} />
      {/* §9.3 — 연결이 끊기면 모든 화면 위에 알린다. 온라인일 때는 아무것도 렌더하지 않는다. */}
      <OfflineBanner />
      <main id="main" className="flex-1">
        {children}
      </main>
      {effectiveDisclaimer ? <DisclaimerBar /> : null}
      {effectiveTabBar ? <TabBar /> : null}
    </div>
  );
}

/**
 * 각 페이지에서 세부 헤더/탭바 설정을 커스텀하기 위해 사용하는 래퍼 컴포넌트입니다.
 * 루트의 PersistentAppLayout과 연동되어 실제 DOM 헤더를 재생성하지 않고
 * 상단 메타데이터만 동기화하여 깜빡임 없는 전환을 보장합니다.
 */
export function AppShell({
  title,
  children,
  disclaimer,
  back,
  tabBar,
  headerAction,
}: {
  title?: string;
  children: ReactNode;
  disclaimer?: boolean;
  back?: boolean;
  tabBar?: boolean;
  headerAction?: ReactNode;
}) {
  const { setConfig } = useAppShellContext();

  useEffect(() => {
    setConfig({
      title,
      disclaimer,
      back,
      tabBar,
      headerAction,
    });

    return () => {
      // 페이지 전환 시 이전 페이지의 커스텀 config 초기화
      setConfig({});
    };
  }, [title, disclaimer, back, tabBar, headerAction, setConfig]);

  return <>{children}</>;
}
