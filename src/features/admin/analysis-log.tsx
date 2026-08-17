/**
 * CCTV 분석 로그 — 상세서 §5.5, §9.4
 *
 * 이 화면이 존재하는 이유: 모델이 왜 그렇게 판단했는지 담당자가 확인할 수 있어야
 * 점수를 신뢰하거나 반박할 수 있다. **Gemini `reasoning` 원문이 노출되는 유일한
 * 화면**이다 — 시민 화면(③)에서는 쿼리 단계에서 아예 제외한다 (§5.3·F27).
 *
 * `confidence < 0.5` 행을 강조하는 이유(§9.4): 낮은 신뢰도 판단을 그대로 근거로
 * 삼으면 예산이 엉뚱한 곳에 간다. 눈에 띄게 만들어 재확인을 유도한다.
 */
import { Badge } from "@/components/base";
import type { CctvLogRow } from "@/lib/data";

/** §9.4 — 이 미만은 저신뢰로 표시한다 */
const LOW_CONFIDENCE = 0.5;

function LogRow({ log }: { log: CctvLogRow }) {
  const low = log.confidence < LOW_CONFIDENCE;

  return (
    <li
      className="flex flex-col gap-2 rounded-[10px] p-3"
      style={{
        border: "1px solid var(--border)",
        /*
         * §5.5는 저신뢰 행 배경으로 `#FFFBEB`를 명시하지만 raw hex를 쓰면
         * 다크 모드에서 흰 배경에 흰 글씨가 된다. 같은 의미의 토큰을 쓴다 (§10.1).
         */
        backgroundColor: low ? "var(--badge-warning-bg)" : "var(--card)",
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-body num font-semibold">{log.cctv_id}</span>
        {log.cell_id ? (
          <span className="text-caption num" style={{ color: "var(--muted-foreground)" }}>
            {log.cell_id}
          </span>
        ) : null}
        {low ? (
          <Badge tone="warning">저신뢰</Badge>
        ) : (
          <Badge tone="neutral" icon={null}>
            신뢰도 {log.confidence.toFixed(2)}
          </Badge>
        )}
      </div>

      {/* 관리자 전용 — 모델 서술 원문 */}
      {log.reasoning ? <p className="text-body-sm">{log.reasoning}</p> : null}

      <div
        className="text-caption flex flex-wrap gap-3"
        style={{ color: "var(--muted-foreground)" }}
      >
        <span>프롬프트 {log.prompt_version}</span>
        <span>모델 {log.model_version}</span>
        <time dateTime={log.analyzed_at}>{log.analyzed_at}</time>
        {low ? <span className="num">신뢰도 {log.confidence.toFixed(2)}</span> : null}
      </div>

      {/* 원본 응답은 기본으로 접어 둔다. 필요할 때만 펼쳐 본다 */}
      <details>
        <summary className="text-caption font-semibold" style={{ cursor: "pointer" }}>
          원본 응답 (raw_json)
        </summary>
        <pre
          className="text-caption table-scroll mt-2 rounded-[6px] p-2"
          style={{ backgroundColor: "var(--muted)", whiteSpace: "pre" }}
        >
          {JSON.stringify(log.raw_json, null, 2)}
        </pre>
      </details>
    </li>
  );
}

export function AnalysisLog({ logs }: { logs: readonly CctvLogRow[] }) {
  if (logs.length === 0) {
    return (
      <p className="text-body-sm py-8 text-center" style={{ color: "var(--muted-foreground)" }}>
        분석 로그가 아직 없습니다. CCTV 분석 파이프라인이 실행되면 여기에 쌓입니다.
      </p>
    );
  }

  const lowCount = logs.filter((l) => l.confidence < LOW_CONFIDENCE).length;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-body-sm" aria-live="polite">
        분석 <span className="num font-semibold">{logs.length}</span>건
        {lowCount > 0 ? (
          <span style={{ color: "var(--muted-foreground)" }}>
            {" · "}저신뢰 <span className="num font-semibold">{lowCount}</span>건 재확인 필요
          </span>
        ) : null}
      </p>
      <ul className="flex list-none flex-col gap-2">
        {logs.map((log) => (
          <LogRow key={log.id} log={log} />
        ))}
      </ul>
    </div>
  );
}
