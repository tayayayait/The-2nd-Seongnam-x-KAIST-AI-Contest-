/**
 * Phase별 화면이 채워지기 전까지의 임시 자리 표시.
 * 각 Phase에서 실제 화면으로 교체되며, Phase 9 종료 시점에 이 파일은 삭제된다.
 *
 * EmptyState(§4.10) 규격을 따른다 — 아이콘 + 제목 + 설명 + 액션.
 */
export function PhasePlaceholder({
  heading,
  phase,
  summary,
}: {
  heading: string;
  phase: string;
  summary: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
      <h1 className="text-h2">{heading}</h1>
      <p className="text-body-sm mt-3 max-w-prose" style={{ color: "var(--muted-foreground)" }}>
        {summary}
      </p>
      <p
        className="text-overline mt-6 rounded-[6px] px-3 py-1"
        style={{ backgroundColor: "var(--muted)", color: "var(--muted-foreground)" }}
      >
        {phase} 작업 예정
      </p>
    </div>
  );
}
