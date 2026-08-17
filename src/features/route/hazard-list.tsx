/**
 * 경로 위험 목록·범례 — 상세서 §5.2 / §8.2
 *
 * 지도 마커는 마우스로 정확히 눌러야 하고, SDK가 뜨지 않으면 아예 사라진다
 * (§9.3). 같은 정보를 목록으로도 내면 키보드만으로 순회할 수 있고 지도가
 * 없는 환경에서도 "이 경로에 무엇이 있는지"가 남는다.
 *
 * 목록과 지도는 같은 선택 상태를 공유한다 — 목록에서 고르면 지도 마커가
 * 강조되고, 마커를 누르면 목록 항목이 강조된다. 양쪽이 따로 놀면 사용자가
 * 둘을 대조하는 일을 대신 해야 한다.
 */
import { Badge } from "@/components/base";
import { gradeOf } from "@/lib/risk";
import type { RouteHazards, SelectedHazard } from "@/lib/route-hazards";

/** 지도 위 범례. 색만으로 구분하지 않도록 아이콘 모양과 글자를 함께 싣는다 (§1.3). */
export function RouteHazardLegend({ hazards }: { hazards: RouteHazards }) {
  const accidents = hazards.points.filter((p) => p.kind === "accident").length;
  const schools = hazards.points.filter((p) => p.kind === "school_zone").length;
  const segments = hazards.segments.length;

  if (accidents + schools + segments === 0) return null;

  const items = [
    segments > 0 ? { color: "var(--risk-4)", label: `주의 구간 ${segments}`, shape: "▲" } : null,
    accidents > 0
      ? { color: "var(--cat-accident)", label: `사고다발 ${accidents}`, shape: "✦" }
      : null,
    schools > 0
      ? { color: "var(--cat-school_zone)", label: `어린이보호 ${schools}`, shape: "●" }
      : null,
  ].filter((x): x is { color: string; label: string; shape: string } => x !== null);

  return (
    <div
      className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[10px] px-2.5 py-1.5"
      style={{
        zIndex: "var(--z-map-control)",
        backgroundColor: "var(--card)",
        boxShadow: "var(--shadow-m)",
      }}
    >
      {items.map((item) => (
        <span key={item.label} className="text-caption flex items-center gap-1 font-semibold">
          <span aria-hidden="true" style={{ color: item.color }}>
            {item.shape}
          </span>
          {item.label}
        </span>
      ))}
    </div>
  );
}

export function RouteHazardList({
  hazards,
  selectedId,
  onSelect,
  loading = false,
}: {
  hazards: RouteHazards;
  selectedId: string | null;
  onSelect: (hazard: SelectedHazard) => void;
  loading?: boolean;
}) {
  const rows: {
    id: string;
    tone: string;
    kind: string;
    title: string;
    detail: string;
    hazard: SelectedHazard;
  }[] = [
    ...hazards.segments.map((s) => ({
      id: s.id,
      tone: `var(--risk-${s.grade === "unknown" ? "unknown" : s.grade})`,
      kind: `주의 구간 · ${gradeOf(s.score, 1).citizenLabel}`,
      title: s.area,
      detail: `${s.lengthM}m · ${s.cause}`,
      hazard: { type: "segment", value: s } as SelectedHazard,
    })),
    ...hazards.points.map((p) => ({
      id: p.id,
      tone: p.kind === "accident" ? "var(--cat-accident)" : "var(--cat-school_zone)",
      kind: p.kind === "accident" ? "사고다발지역" : "어린이보호구역",
      title: p.title,
      detail: p.distM <= 0 ? p.summary : `경로에서 약 ${p.distM}m · ${p.summary}`,
      hazard: { type: "point", value: p } as SelectedHazard,
    })),
  ];

  if (loading && rows.length === 0) {
    return (
      <p className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
        경로 주변 위험 정보를 불러오는 중입니다…
      </p>
    );
  }

  if (rows.length === 0) {
    // §9.4 — 침묵하지 않는다. "표시할 것이 없다"와 "확인하지 못했다"는 다르다.
    return (
      <p
        className="text-body-sm rounded-[10px] px-3 py-2"
        style={{ backgroundColor: "var(--muted)", color: "var(--muted-foreground)" }}
      >
        이 경로에서는 사고다발지역·어린이보호구역·주의 이상 구간이 확인되지 않았습니다.
      </p>
    );
  }

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-body-sm font-semibold">
          이 경로에서 만나는 위험 <span className="num text-accent">{rows.length}</span>곳
        </h3>
        <span className="text-caption" style={{ color: "var(--muted-foreground)" }}>
          누르면 지도에서 위치와 원인을 봅니다
        </span>
      </div>

      <ul className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
        {rows.map((row) => {
          const active = row.id === selectedId;
          return (
            <li key={row.id}>
              <button
                type="button"
                onClick={() => onSelect(row.hazard)}
                aria-pressed={active}
                className="flex min-h-11 w-full items-start gap-2.5 rounded-[10px] border px-2.5 py-2 text-left transition-colors hover:bg-[var(--muted)]"
                style={{
                  borderColor: active ? "var(--accent)" : "var(--border)",
                  backgroundColor: active ? "var(--muted)" : "transparent",
                }}
              >
                {/* 색 단독 인코딩 금지 (§1.3) — 색 막대 옆에 종류를 글자로 적는다 */}
                <span
                  aria-hidden="true"
                  className="mt-1 h-4 w-1 shrink-0 rounded-full"
                  style={{ backgroundColor: row.tone }}
                />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="neutral">{row.kind}</Badge>
                    <span className="text-body-sm font-semibold">{row.title}</span>
                  </span>
                  <span className="text-caption" style={{ color: "var(--muted-foreground)" }}>
                    {row.detail}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
