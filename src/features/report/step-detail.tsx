/**
 * 단계 3 — 내용 · 상세서 §5.4, §9.7
 *
 * 위험 유형은 **영문 키 8종**으로 저장한다 (§3.3). 한글 라벨을 DB에 넣으면
 * 표기를 바꾸는 순간 기존 데이터가 전부 깨진다.
 *
 * 유형 그리드는 단일 선택이므로 `radiogroup` + roving tabindex로 만든다.
 * 라디오 8개를 전부 Tab 순서에 넣으면 키보드 사용자가 그룹 하나를 지나는 데
 * Tab을 여덟 번 눌러야 한다.
 */
import { useEffect, useRef } from "react";

import { SegmentedControl, TextAreaField } from "@/components/base";
import { HAZARD_ICONS, WarningIcon } from "@/components/icons";
import { HAZARD_TYPES, URGENCY, type HazardKey } from "@/lib/risk";
import { DESCRIPTION_MAX } from "./state";

const URGENCY_OPTIONS = URGENCY.map((u) => ({ value: u.key, label: u.label }));

export function StepDetail({
  hazardType,
  description,
  urgency,
  error,
  onChange,
}: {
  hazardType: HazardKey | null;
  description: string;
  urgency: "normal" | "urgent";
  /** 유형 미선택 상태로 제출을 시도했을 때 (§9.7) */
  error: string | null;
  onChange: (patch: {
    hazardType?: HazardKey;
    description?: string;
    urgency?: "normal" | "urgent";
  }) => void;
}) {
  const groupRef = useRef<HTMLDivElement>(null);

  // §9.7 — 에러가 뜨면 해당 그룹으로 포커스를 옮긴다. 화면 아래에서 제출했을 때
  // 위쪽 에러 문구를 못 보고 "왜 안 되지"로 끝나는 것을 막는다.
  useEffect(() => {
    if (!error) return;
    const first = groupRef.current?.querySelector<HTMLButtonElement>("button");
    first?.focus();
  }, [error]);

  /** 방향키로 유형을 옮긴다 (radiogroup 표준 동작) */
  function onKeyDown(event: React.KeyboardEvent) {
    const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();

    const current = HAZARD_TYPES.findIndex((h) => h.key === hazardType);
    const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
    const from = current === -1 ? (forward ? -1 : 0) : current;
    const next = (from + (forward ? 1 : -1) + HAZARD_TYPES.length) % HAZARD_TYPES.length;

    const option = HAZARD_TYPES[next];
    if (!option) return;
    onChange({ hazardType: option.key });
    groupRef.current?.querySelectorAll<HTMLButtonElement>("button")[next]?.focus();
  }

  return (
    <div className="flex flex-col gap-6">
      <fieldset className="flex flex-col gap-2">
        <legend className="text-label mb-2">
          위험 유형
          <span style={{ color: "var(--destructive)" }} aria-hidden="true">
            {" *"}
          </span>
        </legend>

        {error ? (
          <p
            role="alert"
            className="text-caption mb-1 flex items-center gap-1"
            style={{ color: "var(--destructive)" }}
          >
            <WarningIcon size={14} aria-hidden="true" className="shrink-0" />
            {error}
          </p>
        ) : null}

        <div
          ref={groupRef}
          role="radiogroup"
          aria-label="위험 유형"
          aria-required="true"
          aria-invalid={error ? true : undefined}
          onKeyDown={onKeyDown}
          className="grid grid-cols-2 gap-2 md:grid-cols-4"
        >
          {HAZARD_TYPES.map((hazard, index) => {
            const selected = hazard.key === hazardType;
            const Icon = HAZARD_ICONS[hazard.key];
            // roving tabindex — 선택된 항목만 Tab으로 들어온다.
            const focusable = selected || (hazardType === null && index === 0);
            return (
              <button
                key={hazard.key}
                type="button"
                role="radio"
                aria-checked={selected}
                tabIndex={focusable ? 0 : -1}
                onClick={() => onChange({ hazardType: hazard.key })}
                className="text-body-sm flex min-h-14 items-center justify-center gap-2 rounded-[10px] px-2 font-semibold transition-colors"
                style={{
                  transitionDuration: "var(--dur-fast)",
                  cursor: "pointer",
                  backgroundColor: selected ? "var(--accent)" : "var(--card)",
                  color: selected ? "var(--on-accent)" : "var(--color-fg)",
                  // 선택 상태를 색으로만 표현하지 않는다 — 테두리도 두꺼워진다 (§1.3)
                  border: selected ? "2px solid var(--accent)" : "1px solid var(--border)",
                }}
              >
                {Icon ? (
                  <Icon
                    size={20}
                    weight={selected ? "fill" : "regular"}
                    aria-hidden="true"
                    className="shrink-0"
                  />
                ) : null}
                {hazard.label}
              </button>
            );
          })}
        </div>
      </fieldset>

      <TextAreaField
        label="상세 설명"
        value={description}
        maxLength={DESCRIPTION_MAX}
        helper="어떤 점이 위험한지 적어 주세요. 비워 두어도 제보할 수 있습니다."
        placeholder="예) 인도가 끊겨 차도로 걸어야 합니다."
        onChange={(e) => onChange({ description: e.target.value })}
      />

      <div className="flex flex-col gap-2">
        <p className="text-label" id="urgency-label">
          긴급도
        </p>
        <SegmentedControl
          options={URGENCY_OPTIONS}
          value={urgency}
          onChange={(next) => onChange({ urgency: next })}
          ariaLabel="긴급도 선택"
        />
        <p className="text-caption" style={{ color: "var(--muted-foreground)" }}>
          당장 사고가 날 수 있는 상태라면 긴급을 선택해 주세요.
        </p>
      </div>
    </div>
  );
}
