/**
 * PlaceField — 장소 검색 입력 (상세서 §5.2)
 *
 * 출발지·도착지가 **같은 컴포넌트**를 쓴다. 출발지를 읽기 전용으로 두면
 * 위치 권한이 거부됐을 때(§9.2 `denied`) 화면을 아예 쓸 수 없다.
 * "직접 입력해 주세요"라고 안내하면서 입력란이 없으면 안 된다.
 *
 * 검색 경로 2개를 합친다 (§3.2-a):
 *   - 건물명·상호 → 네이버 지역검색 **서버 프록시** (CORS·Secret 때문에 필수)
 *   - 주소       → Maps JS `geocode()` 클라이언트 직접 호출
 * POI를 앞에 둔다. 사람이 먼저 떠올리는 건 상호이지 주소가 아니다.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { Badge, TextField } from "@/components/base";
import { geocode } from "@/lib/naver-map";
import { searchPoi } from "@/lib/poi-search.server";
import { getSeongnamRegionBadge, sortPlacesBySeongnamPriority } from "@/lib/seongnam-priority";
import type { LatLng } from "@/lib/geo";

export interface Place extends LatLng {
  label: string;
  /** 도로명 주소. 같은 이름의 상호를 구분하는 근거가 된다. */
  sub?: string | undefined;
  /** 성남시 구역 라벨 (분당구, 수정구, 중원구, 성남시 등) */
  badge?: string | null | undefined;
}

/** §5.2 자동완성 최대 6개 */
const MAX_SUGGESTIONS = 6;
const DEBOUNCE_MS = 300;

export interface PlaceFieldProps {
  label: string;
  text: string;
  onTextChange: (next: string) => void;
  onPick: (place: Place) => void;
  required?: boolean | undefined;
  helper?: string | undefined;
  error?: string | undefined;
  placeholder?: string | undefined;
  startIcon?: ReactNode | undefined;
  /** 입력란 우측에 인라인으로 결합할 액션 (예: 현재 위치 버튼) */
  rightAction?: ReactNode | undefined;
  className?: string | undefined;
  /** 목록 id 충돌을 막는다. 한 화면에 두 개가 뜬다. */
  idPrefix: string;
}

export function PlaceField({
  label,
  text,
  onTextChange,
  onPick,
  required,
  helper,
  error,
  placeholder,
  startIcon,
  rightAction,
  className = "",
  idPrefix,
}: PlaceFieldProps) {
  const [suggestions, setSuggestions] = useState<Place[]>([]);
  const [noMatch, setNoMatch] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const debounceRef = useRef<number | null>(null);
  /** 늦게 도착한 응답이 최신 입력을 덮어쓰지 않게 한다. */
  const seqRef = useRef(0);
  const listboxId = `${idPrefix}-listbox`;

  useEffect(() => {
    const query = text.trim();
    if (query.length < 2) {
      setSuggestions([]);
      setNoMatch(false);
      setActiveIdx(-1);
      return;
    }

    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      const seq = seqRef.current + 1;
      seqRef.current = seq;

      void Promise.all([
        // §9.3 — 한쪽이 실패해도 다른 쪽 결과는 살린다.
        searchPoi({ data: { query } }).catch(() => []),
        geocode(query).catch(() => []),
      ]).then(([poi, addresses]) => {
        if (seqRef.current !== seq) return;

        const rawList: Place[] = [
          ...poi.map((p) => ({
            lat: p.lat,
            lng: p.lng,
            label: p.label,
            sub: p.address,
            badge: getSeongnamRegionBadge(p),
          })),
          ...addresses.map((a) => ({
            lat: a.lat,
            lng: a.lng,
            label: a.label,
            badge: getSeongnamRegionBadge(a),
          })),
        ];

        // 성남시 관내 장소를 최우선으로 정렬 및 중복 제거
        const prioritized = sortPlacesBySeongnamPriority(rawList, query);
        const sliced = prioritized.slice(0, MAX_SUGGESTIONS);

        setSuggestions(sliced);
        setNoMatch(sliced.length === 0);
        setActiveIdx(-1);
      });
    }, DEBOUNCE_MS);

    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [text]);

  function pick(place: Place) {
    setSuggestions([]);
    setNoMatch(false);
    setActiveIdx(-1);
    onPick(place);
  }

  /** §5.2 — `↑↓` 이동, `Enter` 선택, `Esc` 닫기 */
  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (suggestions.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => (i + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === "Enter" && activeIdx >= 0) {
      e.preventDefault();
      pick(suggestions[activeIdx]!);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setSuggestions([]);
      setActiveIdx(-1);
    }
  }

  return (
    <div className={`relative ${className}`}>
      <div className="flex items-end gap-1.5">
        <div className="min-w-0 flex-1">
          <TextField
            label={label}
            required={required ?? false}
            value={text}
            error={error}
            helper={helper}
            placeholder={placeholder ?? ""}
            startIcon={startIcon}
            role="combobox"
            aria-expanded={suggestions.length > 0}
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={activeIdx >= 0 ? `${listboxId}-${activeIdx}` : undefined}
            onKeyDown={onKeyDown}
            onChange={(e) => onTextChange(e.target.value)}
          />
        </div>
        {rightAction ? <div className="shrink-0">{rightAction}</div> : null}
      </div>

      {suggestions.length > 0 ? (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={`${label} 검색 결과 (성남시 우선)`}
          className="absolute inset-x-0 mt-1 overflow-hidden rounded-[10px]"
          style={{
            zIndex: "var(--z-sticky)",
            backgroundColor: "var(--card)",
            border: "1px solid var(--border)",
            boxShadow: "var(--shadow-3)",
          }}
        >
          {suggestions.map((s, i) => (
            <li
              key={`${s.label}-${s.lat},${s.lng}`}
              id={`${listboxId}-${i}`}
              role="option"
              aria-selected={i === activeIdx}
            >
              {/*
                tabIndex={-1}: 포커스는 입력란에 남고 이동은 ↑↓가 담당한다.
                combobox 패턴에서 목록 항목이 Tab 순서에 끼면 조작이 어긋난다.
              */}
              <button
                type="button"
                tabIndex={-1}
                className="text-body-sm flex min-h-14 w-full flex-col justify-center gap-0.5 px-4 py-2 text-left transition-colors"
                style={{
                  cursor: "pointer",
                  backgroundColor: i === activeIdx ? "var(--muted)" : "transparent",
                }}
                onMouseEnter={() => setActiveIdx(i)}
                onClick={() => pick(s)}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{s.label}</span>
                  {s.badge ? (
                    <Badge
                      tone={
                        s.badge === "분당구"
                          ? "info"
                          : s.badge === "수정구"
                            ? "neutral"
                            : s.badge === "중원구"
                              ? "success"
                              : "neutral"
                      }
                      icon={null}
                      className="shrink-0 text-[11px] font-semibold px-1.5 py-0.5"
                    >
                      {s.badge}
                    </Badge>
                  ) : null}
                </div>
                {s.sub ? (
                  <span
                    className="text-caption truncate"
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    {s.sub}
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {/* §9.7 — 0건을 침묵으로 넘기지 않는다 */}
      {noMatch ? (
        <p role="status" className="text-caption mt-1" style={{ color: "var(--muted-foreground)" }}>
          성남시 및 인근 지역에서 검색 결과가 없습니다. 다른 장소명이나 도로명 주소로 찾아보세요.
        </p>
      ) : null}
    </div>
  );
}
