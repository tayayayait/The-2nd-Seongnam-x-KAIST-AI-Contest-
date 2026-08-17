/**
 * SegmentedControl — 상세서 §4.8
 *
 * 주야간 전환에 Switch를 쓰지 않는 이유: 주간/야간은 on/off가 아니라
 * **두 개의 동등한 모드**이며, 현재 상태를 한눈에 읽을 수 있어야 한다.
 *
 * 선택 상태는 배경 + weight 600 + 아이콘 fill **3중 표현**으로 나타낸다.
 * 색상 단독 표현 금지 (§1.3).
 */
import type { Icon } from "../icons";

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  Icon?: Icon | undefined;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className = "",
}: {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={`inline-flex min-h-10 shrink-0 items-center gap-1 rounded-full p-1 ${className}`}
      style={{ backgroundColor: "var(--muted)" }}
    >
      {options.map((opt) => {
        const selected = opt.value === value;
        const OptIcon = opt.Icon;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(opt.value)}
            className="text-body-sm inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 transition-colors"
            style={{
              transitionDuration: "var(--dur-fast)",
              cursor: "pointer",
              backgroundColor: selected ? "var(--accent)" : "transparent",
              color: selected ? "var(--on-accent)" : "var(--secondary)",
              // 3중 표현 중 두 번째 — 굵기
              fontWeight: selected ? 600 : 400,
            }}
          >
            {OptIcon ? (
              // 3중 표현 중 세 번째 — 아이콘 채움
              <OptIcon size={16} weight={selected ? "fill" : "regular"} aria-hidden="true" />
            ) : null}
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
