/**
 * Card / RouteCard — 상세서 §4.3
 *
 * 규칙:
 *  - **그림자와 테두리를 동시에 쓰지 않는다.** 일반 카드는 테두리만,
 *    지도 위에 부유할 때만 --shadow-map.
 *  - Interactive는 최소 높이 72px.
 *  - selected를 테두리 색만으로 표현하지 않는다. 좌측 4px 바를 함께 쓴다.
 *  - **중첩 인터랙티브 금지.** 카드 안에 버튼이 있으면 카드를 <button>으로 감싸지 않는다.
 */
import type { ReactNode } from "react";

export function Card({
  children,
  floating = false,
  className = "",
  style,
  onClick,
}: {
  children: ReactNode;
  /** 지도 위에 떠 있는 카드만 true (§2.7) */
  floating?: boolean | undefined;
  className?: string | undefined;
  style?: React.CSSProperties | undefined;
  onClick?: (() => void) | undefined;
}) {
  return (
    <div
      onClick={onClick}
      className={`rounded-[14px] p-4 md:p-5 ${className}`}
      style={{
        backgroundColor: "var(--card)",
        // 그림자와 테두리 중 하나만 (§2.7)
        border: floating ? "none" : "1px solid var(--border)",
        boxShadow: floating ? "var(--shadow-m)" : "none",
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/**
 * 선택 가능한 카드. 전체 영역이 클릭 타깃이다.
 * 카드 내부에 별도 버튼이 필요하면 이 컴포넌트를 쓰지 말고
 * <article> + 제목 <a>::after{inset:0} 패턴을 쓴다 (§4.3).
 */
export function SelectableCard({
  selected = false,
  onSelect,
  children,
  className = "",
}: {
  selected?: boolean;
  onSelect: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`relative flex min-h-18 w-full flex-col overflow-hidden rounded-[14px] p-4 text-left transition-colors ${className}`}
      style={{
        transitionDuration: "var(--dur-fast)",
        cursor: "pointer",
        backgroundColor: "var(--card)",
        border: selected ? "2px solid var(--accent)" : "1px solid var(--border)",
      }}
    >
      {/* 선택 상태를 테두리 색 단독으로 표현하지 않는다 (§4.3) */}
      {selected ? (
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-0 w-1"
          style={{ backgroundColor: "var(--accent)" }}
        />
      ) : null}
      {children}
    </button>
  );
}
