/**
 * 단계 4 — 확인 · 전송 · 상세서 §5.4, §9.3
 *
 * **절대 규칙: AI 분석이 실패해도 제보는 성공이다.**
 * 사용자가 사진을 찍고 위치를 맞추고 유형을 고른 노동은 이미 끝났다.
 * Gemini가 응답하지 않는 것은 사용자 잘못이 아니므로 "실패"로 되돌리지 않는다.
 * 실패로 처리하는 유일한 경우는 **사진 업로드 자체가 안 된 때**다.
 */
import { Link } from "@tanstack/react-router";

import { Badge, Button, Card } from "@/components/base";
import { CheckCircleIcon, WarningIcon } from "@/components/icons";
import { HAZARD_LABEL } from "@/lib/risk";
import type { SubmitPhase, SubmitResult } from "./state";

/** 진행 단계 문구 (§5.4) */
const PHASE_MESSAGE: Partial<Record<SubmitPhase, string>> = {
  uploading: "1/2 사진 업로드 중…",
  analyzing: "2/2 AI가 분석 중입니다…",
};

/** 심각도 `●●●○○ (3/5)` — 점만으로는 읽히지 않으므로 숫자를 반드시 병기한다 (§1.3). */
function Severity({ value }: { value: number }) {
  const filled = Math.max(0, Math.min(5, value));
  return (
    <p className="text-body flex items-center gap-2">
      <span aria-hidden="true" style={{ color: "var(--accent)", letterSpacing: "0.1em" }}>
        {"●".repeat(filled)}
        <span style={{ color: "var(--border)" }}>{"○".repeat(5 - filled)}</span>
      </span>
      <span className="num">심각도 {filled} / 5</span>
    </p>
  );
}

export function StepSubmit({
  phase,
  result,
  error,
  previewUrl,
  address,
  hazardType,
  description,
  urgency,
  onSubmit,
  onRetry,
}: {
  phase: SubmitPhase;
  result: SubmitResult | null;
  error: string | null;
  previewUrl: string | null;
  address: string | null;
  hazardType: string | null;
  description: string;
  urgency: "normal" | "urgent";
  onSubmit: () => void;
  onRetry: () => void;
}) {
  const sending = phase === "uploading" || phase === "analyzing";

  // ── 완료 화면 ──────────────────────────────────────────────────────────
  if (phase === "done" && result) {
    return (
      <div className="flex flex-col items-center gap-5 py-6 text-center">
        <CheckCircleIcon
          size={56}
          weight="fill"
          aria-hidden="true"
          style={{ color: "var(--success)" }}
        />

        <div>
          <h2 className="text-h3">제보가 접수되었습니다</h2>
          {!result.analyzed ? (
            <p className="text-body-sm mt-2" style={{ color: "var(--muted-foreground)" }}>
              AI 분석은 잠시 후 완료됩니다.
            </p>
          ) : null}
        </div>

        {result.reportNo ? (
          <p className="text-body-sm">
            접수번호 <span className="num font-semibold">{result.reportNo}</span>
          </p>
        ) : null}

        <Card className="w-full text-left">
          <div className="flex flex-col gap-3">
            <p className="text-label" style={{ color: "var(--muted-foreground)" }}>
              AI 분류
            </p>
            {result.analyzed ? (
              <>
                {result.category ? (
                  <div>
                    <Badge tone="info">{HAZARD_LABEL[result.category] ?? result.category}</Badge>
                  </div>
                ) : null}
                {result.severity !== null ? <Severity value={result.severity} /> : null}
                {result.summary ? <p className="text-body-sm">{result.summary}</p> : null}
              </>
            ) : (
              /* §5.4 — 스켈레톤이 아니라 명시적인 상태 Badge를 쓴다.
                 스켈레톤은 "곧 온다"는 뜻이라 영영 안 올 수도 있는 상황과 맞지 않는다. */
              <div>
                <Badge tone="neutral" icon={null}>
                  분석 대기 중
                </Badge>
              </div>
            )}
          </div>
        </Card>

        <div className="flex w-full flex-col gap-2">
          <Button size="lg" fullWidth asChild>
            <Link to="/my-reports">내 제보 보기</Link>
          </Button>
          <Button variant="secondary" fullWidth asChild>
            <Link to="/map">지도로 돌아가기</Link>
          </Button>
        </div>
      </div>
    );
  }

  // ── 전송 중 ───────────────────────────────────────────────────────────
  if (sending) {
    return (
      <div className="flex flex-col items-center gap-4 py-12" aria-busy="true">
        <span
          className="sw-spin inline-block h-8 w-8 rounded-full"
          aria-hidden="true"
          style={{ border: "3px solid var(--accent)", borderTopColor: "transparent" }}
        />
        <p className="text-body font-semibold" aria-live="polite">
          {PHASE_MESSAGE[phase]}
        </p>
        <p className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
          얼굴을 가린 사진만 전송됩니다.
        </p>
      </div>
    );
  }

  // ── 확인 화면 ─────────────────────────────────────────────────────────
  return (
    <div className="flex flex-col gap-4">
      {error ? (
        <p
          role="alert"
          className="text-body-sm flex items-start gap-2 rounded-[10px] p-3"
          style={{ backgroundColor: "var(--badge-danger-bg)", color: "var(--badge-danger-fg)" }}
        >
          <WarningIcon size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          {error}
        </p>
      ) : null}

      {previewUrl ? (
        <img
          src={previewUrl}
          alt="전송될 제보 사진 (얼굴 가림 처리 완료)"
          className="w-full rounded-[10px]"
          style={{ border: "1px solid var(--border)" }}
        />
      ) : null}

      <Card>
        <dl className="flex flex-col gap-3">
          <div>
            <dt className="text-label" style={{ color: "var(--muted-foreground)" }}>
              위치
            </dt>
            <dd className="text-body">{address ?? "주소를 찾을 수 없습니다"}</dd>
          </div>
          <div>
            <dt className="text-label" style={{ color: "var(--muted-foreground)" }}>
              위험 유형
            </dt>
            <dd className="text-body">
              {hazardType ? (HAZARD_LABEL[hazardType] ?? hazardType) : "—"}
            </dd>
          </div>
          {description.trim() ? (
            <div>
              <dt className="text-label" style={{ color: "var(--muted-foreground)" }}>
                상세 설명
              </dt>
              <dd className="text-body whitespace-pre-wrap">{description}</dd>
            </div>
          ) : null}
          <div>
            <dt className="text-label" style={{ color: "var(--muted-foreground)" }}>
              긴급도
            </dt>
            <dd>
              {urgency === "urgent" ? (
                <Badge tone="warning">긴급</Badge>
              ) : (
                <Badge tone="neutral" icon={null}>
                  보통
                </Badge>
              )}
            </dd>
          </div>
        </dl>
      </Card>

      <p className="text-caption" style={{ color: "var(--muted-foreground)" }}>
        제보하신 내용은 성남시 보행환경 개선 검토에 활용됩니다. 원본 사진은 전송되지 않습니다.
      </p>

      <Button size="lg" fullWidth onClick={phase === "failed" ? onRetry : onSubmit}>
        {phase === "failed" ? "다시 전송" : "제보 보내기"}
      </Button>
    </div>
  );
}
