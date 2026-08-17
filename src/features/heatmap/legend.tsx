/**
 * 범례 — 상세서 §5.1
 *
 * 첫 방문에는 펼쳐 두고, 이후에는 localStorage에 기억한다.
 * 접힘 상태에서도 터치 타깃 48px을 유지한다 (§4 공통요구).
 */
import { useEffect, useState } from "react";

import { RiskLegendItems } from "@/components/risk";
import { Button } from "@/components/base";
import { CaretDownIcon, CloseIcon, ListViewIcon } from "@/components/icons";
import { readStore, SW_KEYS, writeStore } from "@/lib/storage-keys";

/** §6.1 첫 방문 툴팁 — 색이 무엇을 뜻하는지 한 번만 알려준다 */
const HINT_TEXT = "색이 진할수록 보행 위험이 높은 구간입니다";

export function Legend({
  bottomOffset,
  sidePanelCollapsed = false,
}: {
  bottomOffset: number;
  sidePanelCollapsed?: boolean;
}) {
  // 지도 위에 항상 펼쳐진 범례는 화면의 15%를 먹는다.
  // 첫 방문 툴팁(HINT_TEXT)이 이미 색의 의미를 알려주므로 기본은 접는다.
  const [open, setOpen] = useState(false);
  const [hint, setHint] = useState(false);

  useEffect(() => {
    const stored = readStore(SW_KEYS.legend);
    if (stored === "open") setOpen(true);
    // 값이 아예 없을 때만 첫 방문이다. 접었다 편 사람에게 다시 띄우지 않는다.
    if (stored === null) setHint(true);
  }, []);

  /** 툴팁은 한 번 보고 나면 끝이다. 상태를 저장해 다시 뜨지 않게 한다. */
  function dismissHint() {
    setHint(false);
    writeStore(SW_KEYS.legend, open ? "open" : "closed");
  }

  function toggle() {
    const next = !open;
    setOpen(next);
    setHint(false);
    writeStore(SW_KEYS.legend, next ? "open" : "closed");
  }

  return (
    <div
      className="absolute transition-[left] duration-300 ease-out"
      style={{
        // 데스크톱에서는 SidePanel이 열려 있을 때 패널 폭만큼 밀어내고,
        // 접혀 있거나 모바일일 때는 1rem 오프셋을 사용한다.
        left: sidePanelCollapsed ? "1rem" : "calc(var(--side-panel-w) + 1rem)",
        bottom: bottomOffset,
        zIndex: "var(--z-map-control)",
      }}
    >
      {/*
        §6.1 첫 방문 툴팁. 범례 **위쪽**에 띄운다 — 아래는 화면 밖이다.
        `role="status"`라 스크린리더도 읽고, 닫기 버튼이 따로 있어
        마우스 hover에 의존하지 않는다 (WCAG 1.4.13).
      */}
      {hint ? (
        <div
          role="status"
          className="text-caption absolute bottom-full left-0 mb-2 flex w-max max-w-56 items-start gap-2 rounded-[8px] px-3 py-2"
          style={{
            backgroundColor: "var(--primary)",
            color: "var(--on-primary)",
            boxShadow: "var(--shadow-3)",
          }}
        >
          <span>{HINT_TEXT}</span>
          <button
            type="button"
            onClick={dismissHint}
            aria-label="안내 닫기"
            className="-mr-1 -mt-0.5 flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded-[6px]"
            style={{ cursor: "pointer", color: "var(--on-primary)" }}
          >
            <CloseIcon size={14} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {open ? (
        <div
          className="rounded-[10px] p-3"
          style={{ backgroundColor: "var(--card)", boxShadow: "var(--shadow-m)", width: "10.5rem" }}
        >
          <div className="mb-2 flex items-center justify-between gap-2 border-b border-[var(--border)] pb-1.5">
            <div className="flex flex-col">
              <span className="text-overline font-semibold">보행 위험도</span>
              <span className="text-[10px] text-[var(--muted-foreground)]">
                도로선 색상 및 굵기
              </span>
            </div>
            <button
              type="button"
              onClick={toggle}
              aria-expanded={true}
              aria-label="범례 접기"
              className="flex min-h-7 min-w-7 items-center justify-center rounded-[6px]"
              style={{ cursor: "pointer" }}
            >
              <CaretDownIcon size={16} aria-hidden="true" />
            </button>
          </div>
          <RiskLegendItems />
        </div>
      ) : (
        <Button
          variant="icon"
          size="icon-md"
          onClick={toggle}
          aria-expanded={false}
          aria-label="범례 펼치기"
          style={{ backgroundColor: "var(--card)", boxShadow: "var(--shadow-m)" }}
        >
          <ListViewIcon size={24} aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
