/**
 * SidePanel — 상세서 §3.2 (Tablet / Desktop ≥ 768px)
 *
 * `BottomSheet`가 `md:hidden`이라 데스크톱에서는 지도 상세가 **아무것도
 * 보이지 않았다.** 상세서 §4.5는 "지도 관련 상세 정보 = 모바일 BottomSheet /
 * 데스크톱 SidePanel"로 규정하는데 SidePanel 쪽이 구현되지 않은 상태였다.
 * 격자·행정동·도로구간 상세가 전부 데스크톱에서 사라지던 원인이다.
 *
 * 폭은 §3.2의 확정값을 그대로 쓴다: md 320 / lg 400 / xl 440.
 * 본문만 스크롤하고(`overflow-y: auto`) 지도는 고정이다.
 *
 * ⚠ 상세서의 레이아웃 그림은 패널과 지도가 **나란히 놓인 2단 구성**이다.
 *   여기서는 지도를 full-bleed로 두고 패널을 그 위에 얹는다 — 지도를
 *   리사이즈하면 네이버 SDK에 resize 통지가 필요하고 다른 화면의 레이아웃까지
 *   건드려야 한다. 표시되는 정보와 폭은 동일하므로 이 차이는 시각적이다.
 */
import { useState, type ReactNode } from "react";
import { CaretLeftIcon, CaretRightIcon } from "@/components/icons";

export function SidePanel({
  ariaLabel,
  header,
  children,
  collapsed,
  onToggleCollapse,
  defaultCollapsed = false,
}: {
  ariaLabel: string;
  header?: ReactNode | undefined;
  children: ReactNode;
  collapsed?: boolean | undefined;
  onToggleCollapse?: ((collapsed: boolean) => void) | undefined;
  defaultCollapsed?: boolean | undefined;
}) {
  const [internalCollapsed, setInternalCollapsed] = useState(defaultCollapsed);
  const isControlled = collapsed !== undefined;
  const isCollapsed = isControlled ? collapsed : internalCollapsed;

  const handleToggle = () => {
    const next = !isCollapsed;
    if (!isControlled) {
      setInternalCollapsed(next);
    }
    onToggleCollapse?.(next);
  };

  return (
    <aside
      aria-label={ariaLabel}
      // BottomSheet와 정확히 반대로 건다. 두 컨테이너가 동시에 뜨면
      // 같은 내용이 두 번 읽혀 스크린리더 사용자에게 중복이 된다.
      className="hidden md:flex fixed left-0 flex-col transition-transform duration-300 ease-out"
      style={{
        // 폭은 styles.css의 --side-panel-w 하나로만 정의한다. 범례 오프셋이
        // 같은 값을 참조하므로 여기에 숫자를 적으면 두 값이 어긋난다.
        width: "var(--side-panel-w)",
        top: "var(--header-h)",
        bottom: 0,
        zIndex: "var(--z-sheet)",
        backgroundColor: "var(--card)",
        borderRight: "1px solid var(--border)",
        boxShadow: "var(--shadow-m)",
        transform: isCollapsed ? "translateX(-100%)" : "translateX(0)",
      }}
    >
      {header ? (
        <div
          className="shrink-0 flex items-center justify-between gap-2 px-4 pb-3 pt-4"
          style={{ borderBottom: "1px solid var(--border)" }}
        >
          <div className="min-w-0 flex-1">{header}</div>
          <button
            type="button"
            onClick={handleToggle}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--color-fg)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer"
            aria-label="왼쪽 화면 접기"
            title="왼쪽 화면 접기"
          >
            <CaretLeftIcon size={18} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>

      {/* 왼쪽 화면 들어가기/펼치기 토글 핸들 버튼 */}
      <button
        type="button"
        onClick={handleToggle}
        aria-label={isCollapsed ? "왼쪽 화면 펼치기" : "왼쪽 화면 들어가기 (접기)"}
        title={isCollapsed ? "왼쪽 화면 펼치기" : "왼쪽 화면 들어가기 (접기)"}
        aria-expanded={!isCollapsed}
        className="absolute left-full top-1/2 -translate-y-1/2 flex h-14 w-6 items-center justify-center rounded-r-[8px] border border-l-0 bg-[var(--card)] text-[var(--muted-foreground)] shadow-[var(--shadow-m)] hover:bg-[var(--muted)] hover:text-[var(--primary)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] cursor-pointer select-none"
        style={{
          borderColor: "var(--border)",
        }}
      >
        {isCollapsed ? (
          <CaretRightIcon size={16} aria-hidden="true" weight="bold" />
        ) : (
          <CaretLeftIcon size={16} aria-hidden="true" weight="bold" />
        )}
      </button>
    </aside>
  );
}
