/**
 * 수동 마스킹 — 상세서 §5.4 단계 1, §9.6, WCAG 2.5.7 / 2.1.1
 *
 * 언제 쓰나: 얼굴이 검출되지 않았거나 MediaPipe 자체가 로드되지 않았을 때.
 * **가려야 할 것이 남았는데 그냥 올리게 두지 않는다** (§9.6).
 *
 * 조작 수단을 셋 다 제공한다 — 하나라도 빠지면 못 쓰는 사용자가 생긴다:
 *   1. 드래그            — 기본
 *   2. 탭 두 번(시작·끝) — 드래그 불가 사용자 (WCAG 2.5.7 포인터 드래그 대안)
 *   3. 버튼 + 방향키     — 포인터를 아예 안 쓰는 사용자 (WCAG 2.1.1)
 */
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/base";
import { CloseIcon } from "@/components/icons";
import type { PreparedPhoto, Rect } from "./face-blur";

/** 방향키 1회 이동·크기 변경량(이미지 픽셀). Shift와 조합하면 10배. */
const NUDGE = 12;

/** 이보다 적게 움직였으면 드래그가 아니라 탭으로 본다. */
const TAP_SLOP_PX = 10;

/** 버튼으로 추가하는 기본 상자 크기 — 이미지 짧은 변의 25% */
const DEFAULT_BOX_RATIO = 0.25;

function normalize(a: { x: number; y: number }, b: { x: number; y: number }): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

function clampRect(rect: Rect, photo: PreparedPhoto): Rect {
  const width = Math.min(rect.width, photo.width);
  const height = Math.min(rect.height, photo.height);
  return {
    width,
    height,
    x: Math.max(0, Math.min(rect.x, photo.width - width)),
    y: Math.max(0, Math.min(rect.y, photo.height - height)),
  };
}

export function ManualMask({
  photo,
  rects,
  onChange,
}: {
  photo: PreparedPhoto;
  rects: Rect[];
  onChange: (next: Rect[]) => void;
}) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const holderRef = useRef<HTMLDivElement>(null);
  /** 드래그 중이거나 탭 한 번 찍힌 상태의 미리보기 */
  const [draft, setDraft] = useState<Rect | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  /** 탭 두 번 방식에서 첫 번째 탭 위치 */
  const [pendingStart, setPendingStart] = useState<{ x: number; y: number } | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [hint, setHint] = useState("");

  // 준비된 캔버스를 그대로 붙인다. data URL로 바꾸면 메모리를 두 배로 쓴다.
  useEffect(() => {
    const holder = holderRef.current;
    if (!holder) return;
    photo.canvas.style.width = "100%";
    photo.canvas.style.height = "auto";
    photo.canvas.style.display = "block";
    holder.replaceChildren(photo.canvas);
  }, [photo]);

  /** 화면 좌표 → 이미지 픽셀 좌표 */
  function toImage(clientX: number, clientY: number): { x: number; y: number } | null {
    const box = surfaceRef.current?.getBoundingClientRect();
    if (!box || box.width === 0) return null;
    const scale = photo.width / box.width;
    return {
      x: Math.max(0, Math.min(photo.width, (clientX - box.left) * scale)),
      y: Math.max(0, Math.min(photo.height, (clientY - box.top) * scale)),
    };
  }

  function commit(rect: Rect) {
    // 손가락이 살짝 스친 정도는 마스크로 치지 않는다.
    if (rect.width < 8 || rect.height < 8) return;
    onChange([...rects, clampRect(rect, photo)]);
    setSelected(rects.length);
    setHint("가림 상자를 추가했습니다.");
  }

  function onPointerDown(event: React.PointerEvent) {
    const point = toImage(event.clientX, event.clientY);
    if (!point) return;
    startRef.current = point;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: React.PointerEvent) {
    const start = startRef.current;
    if (!start) return;
    const point = toImage(event.clientX, event.clientY);
    if (point) setDraft(normalize(start, point));
  }

  function onPointerUp(event: React.PointerEvent) {
    const start = startRef.current;
    startRef.current = null;
    setDraft(null);
    const point = toImage(event.clientX, event.clientY);
    if (!start || !point) return;

    const box = surfaceRef.current?.getBoundingClientRect();
    const scale = box && box.width > 0 ? photo.width / box.width : 1;
    const moved = Math.hypot(point.x - start.x, point.y - start.y) / scale;

    // 충분히 끌었으면 드래그. 아니면 탭 두 번 방식으로 처리한다 (WCAG 2.5.7).
    if (moved > TAP_SLOP_PX) {
      commit(normalize(start, point));
      setPendingStart(null);
      return;
    }

    if (pendingStart === null) {
      setPendingStart(point);
      setHint("시작점을 찍었습니다. 반대쪽 모서리를 한 번 더 눌러 주세요.");
      return;
    }
    commit(normalize(pendingStart, point));
    setPendingStart(null);
  }

  /** 포인터 없이 상자를 만든다 (WCAG 2.1.1) */
  function addCentered() {
    const size = Math.min(photo.width, photo.height) * DEFAULT_BOX_RATIO;
    commit({
      x: photo.width / 2 - size / 2,
      y: photo.height / 2 - size / 2,
      width: size,
      height: size,
    });
  }

  /** 선택된 상자를 방향키로 옮기고, Shift와 함께 누르면 크기를 바꾼다. */
  function onKeyDown(event: React.KeyboardEvent) {
    if (selected === null) return;
    const current = rects[selected];
    if (!current) return;

    const step = event.altKey ? NUDGE * 10 : NUDGE;
    const resize = event.shiftKey;
    const next = { ...current };

    switch (event.key) {
      case "ArrowLeft":
        if (resize) next.width -= step;
        else next.x -= step;
        break;
      case "ArrowRight":
        if (resize) next.width += step;
        else next.x += step;
        break;
      case "ArrowUp":
        if (resize) next.height -= step;
        else next.y -= step;
        break;
      case "ArrowDown":
        if (resize) next.height += step;
        else next.y += step;
        break;
      case "Delete":
      case "Backspace":
        onChange(rects.filter((_, i) => i !== selected));
        setSelected(null);
        setHint("가림 상자를 지웠습니다.");
        event.preventDefault();
        return;
      default:
        return;
    }

    event.preventDefault();
    next.width = Math.max(16, next.width);
    next.height = Math.max(16, next.height);
    onChange(rects.map((r, i) => (i === selected ? clampRect(next, photo) : r)));
  }

  const preview = draft;

  return (
    <div className="flex flex-col gap-3">
      <div
        ref={surfaceRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onKeyDown={onKeyDown}
        role="application"
        aria-label="사진에서 가릴 영역 지정. 드래그하거나 두 지점을 차례로 누르세요. 방향키로 선택한 상자를 옮기고 Shift와 함께 누르면 크기를 바꿉니다."
        tabIndex={0}
        className="relative touch-none overflow-hidden rounded-[10px]"
        style={{ border: "1px solid var(--border)", cursor: "crosshair" }}
      >
        <div ref={holderRef} />

        {/* 확정된 가림 상자 */}
        {rects.map((rect, index) => (
          <button
            key={`${rect.x}-${rect.y}-${index}`}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setSelected(index);
            }}
            aria-label={`가림 상자 ${index + 1} 선택`}
            aria-pressed={selected === index}
            className="absolute"
            style={{
              left: `${(rect.x / photo.width) * 100}%`,
              top: `${(rect.y / photo.height) * 100}%`,
              width: `${(rect.width / photo.width) * 100}%`,
              height: `${(rect.height / photo.height) * 100}%`,
              backgroundColor: "var(--color-fg)",
              outline: selected === index ? "3px solid var(--accent)" : "none",
              outlineOffset: "1px",
              cursor: "pointer",
            }}
          />
        ))}

        {/* 드래그 미리보기 */}
        {preview ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute"
            style={{
              left: `${(preview.x / photo.width) * 100}%`,
              top: `${(preview.y / photo.height) * 100}%`,
              width: `${(preview.width / photo.width) * 100}%`,
              height: `${(preview.height / photo.height) * 100}%`,
              border: "2px dashed var(--accent)",
              backgroundColor: "color-mix(in srgb, var(--accent) 25%, transparent)",
            }}
          />
        ) : null}

        {/* 탭 두 번 방식의 첫 지점 표식 */}
        {pendingStart ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full"
            style={{
              left: `${(pendingStart.x / photo.width) * 100}%`,
              top: `${(pendingStart.y / photo.height) * 100}%`,
              backgroundColor: "var(--accent)",
              boxShadow: "0 0 0 2px var(--card)",
            }}
          />
        ) : null}
      </div>

      <p className="sr-only" aria-live="polite">
        {hint}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={addCentered}>
          가운데에 가림 상자 추가
        </Button>
        {rects.length > 0 ? (
          <Button
            variant="ghost"
            onClick={() => {
              onChange([]);
              setSelected(null);
              setHint("가림 상자를 모두 지웠습니다.");
            }}
            startIcon={<CloseIcon size={18} />}
          >
            모두 지우기
          </Button>
        ) : null}
        <span className="text-caption" style={{ color: "var(--muted-foreground)" }}>
          {rects.length}곳 지정됨
        </span>
      </div>

      <p className="text-caption" style={{ color: "var(--muted-foreground)" }}>
        얼굴이나 차량 번호판처럼 사람을 알아볼 수 있는 부분을 가려 주세요. 가린 사진만 전송됩니다.
      </p>
    </div>
  );
}
