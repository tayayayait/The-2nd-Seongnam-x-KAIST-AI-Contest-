/**
 * BottomSheet — 상세서 §4.6 (모바일 전용)
 *
 * 스냅 3단계: peek 120px / half 50dvh / full 88dvh
 *
 * **WCAG 2.2 2.5.7 (Dragging Movements) 대응이 이 컴포넌트의 핵심이다.**
 * 드래그로만 조작 가능한 UI는 손떨림·운동장애 사용자가 쓸 수 없다. 그래서:
 *   - 핸들 우측에 펼치기/접기 버튼(44×44)을 둔다
 *   - 핸들에 포커스가 있을 때 ↑/↓ 키로 스냅을 이동한다
 * 드래그는 "추가 수단"이지 유일한 수단이 아니다.
 */
import { useCallback, useRef, useState, type ReactNode } from "react";

import { Button } from "./button";
import { CaretDownIcon, CaretUpIcon } from "../icons";

export type SheetSnap = "peek" | "half" | "full";

const SNAP_ORDER: readonly SheetSnap[] = ["peek", "half", "full"] as const;

/**
 * §4.6 스냅 포인트: peek 120px / half 50dvh / full 88dvh
 *
 * 구현 방식: 시트는 **항상 88dvh 높이**로 두고 `translateY`로 아래로 밀어
 * 보이는 부분만 남긴다. `height`를 애니메이션하지 않는 이유는 §2.9가
 * `width`/`height`/`top`/`left` 애니메이션을 금지하기 때문이다 (레이아웃 스래싱).
 * 허용 속성은 transform / opacity / 색상뿐이다.
 */
const SHEET_HEIGHT = "88dvh";

/** 88dvh 중 아래로 밀어낼 양 = 88dvh − 보이는 높이 */
const SNAP_OFFSET: Record<SheetSnap, string> = {
  peek: "calc(88dvh - 7.5rem)",
  half: "calc(88dvh - 50dvh)",
  full: "0px",
};

const SNAP_LABEL: Record<SheetSnap, string> = {
  peek: "접힘",
  half: "절반 펼침",
  full: "전체 펼침",
};

export function BottomSheet({
  snap,
  onSnapChange,
  header,
  children,
  ariaLabel,
}: {
  snap: SheetSnap;
  onSnapChange: (next: SheetSnap) => void;
  /** 핸들 아래 고정 영역. 드래그 가능 구간에 포함된다. */
  header?: ReactNode | undefined;
  children: ReactNode;
  ariaLabel: string;
}) {
  const index = SNAP_ORDER.indexOf(snap);
  const dragStart = useRef<{ y: number; snap: SheetSnap } | null>(null);
  const [dragging, setDragging] = useState(false);

  const step = useCallback(
    (delta: number) => {
      const next = SNAP_ORDER[Math.min(SNAP_ORDER.length - 1, Math.max(0, index + delta))];
      if (next && next !== snap) onSnapChange(next);
    },
    [index, snap, onSnapChange],
  );

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "ArrowUp") step(1);
    else if (event.key === "ArrowDown") step(-1);
    else if (event.key === "Home") onSnapChange("peek");
    else if (event.key === "End") onSnapChange("full");
    else return;
    event.preventDefault();
  }

  function onPointerDown(event: React.PointerEvent) {
    dragStart.current = { y: event.clientY, snap };
    setDragging(true);
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  function onPointerUp(event: React.PointerEvent) {
    const start = dragStart.current;
    dragStart.current = null;
    setDragging(false);
    if (!start) return;
    // 위로 40px 이상 끌면 한 단계 펼치고, 아래로 40px 이상이면 접는다.
    const dy = event.clientY - start.y;
    if (dy < -40) step(1);
    else if (dy > 40) step(-1);
  }

  const atTop = index === SNAP_ORDER.length - 1;

  return (
    <section
      aria-label={ariaLabel}
      className="fixed inset-x-0 bottom-0 flex flex-col md:hidden"
      style={{
        zIndex: "var(--z-sheet)",
        height: SHEET_HEIGHT,
        transform: `translateY(${SNAP_OFFSET[snap]})`,
        backgroundColor: "var(--card)",
        boxShadow: "var(--shadow-m)",
        borderRadius: "var(--radius-xl) var(--radius-xl) 0 0",
        // 드래그 중에는 전환을 끄고 손가락을 따라가게 한다.
        transition: dragging ? "none" : `transform var(--dur-slow) var(--ease-out)`,
        willChange: "transform",
      }}
    >
      {/* 드래그 가능 영역 — 본문 스크롤과 충돌하지 않도록 핸들·헤더로 한정한다 */}
      <div
        className="shrink-0 touch-none px-4 pb-2 pt-3"
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
      >
        <div className="flex items-center gap-2">
          <div className="flex flex-1 justify-center">
            <div
              role="slider"
              tabIndex={0}
              aria-label={`${ariaLabel} 높이 조절`}
              aria-valuemin={0}
              aria-valuemax={SNAP_ORDER.length - 1}
              aria-valuenow={index}
              aria-valuetext={SNAP_LABEL[snap]}
              onKeyDown={onKeyDown}
              className="h-1 w-9 rounded-full"
              style={{ backgroundColor: "var(--border)", cursor: "grab" }}
            />
          </div>

          {/* WCAG 2.5.7 — 드래그의 버튼 대안 */}
          <Button
            variant="icon"
            size="icon-sm"
            aria-label={atTop ? "시트 접기" : "시트 펼치기"}
            onClick={() => (atTop ? onSnapChange("peek") : step(1))}
          >
            {atTop ? (
              <CaretDownIcon size={20} aria-hidden="true" />
            ) : (
              <CaretUpIcon size={20} aria-hidden="true" />
            )}
          </Button>
        </div>

        {header ? <div className="mt-2">{header}</div> : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">{children}</div>
    </section>
  );
}
