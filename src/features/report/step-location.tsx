/**
 * 단계 2 — 위치 · 상세서 §5.4, §9.2, §9.4
 *
 * 초기 위치 우선순위: **EXIF GPS → 현재 위치 → 성남시청** (§5.4).
 * EXIF가 가장 정확하다 — 지금 서 있는 곳이 아니라 *찍은 곳*의 좌표이기 때문이다.
 *
 * 성남시 밖이면 진행을 막는다. 판정은 `isServiceArea()`로 한다 —
 * 사각 범위만 보면 서울 강남·서초 좌표가 통과한다 (F16).
 */
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/base";
import { CrosshairIcon, WarningIcon } from "@/components/icons";
import { NaverMap, type MapControls } from "@/components/map/naver-map";
import { getCurrentPosition, isServiceArea, type LatLng } from "@/lib/geo";
import { NAVER_MAP_KEY_ID, reverseGeocode } from "@/lib/naver-map";

/** §5.4 — 지도 중앙 고정 핀 40×48 */
function CenterPin() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute left-1/2 top-1/2 z-10"
      // 핀 끝이 정확히 중앙을 가리키도록 아래쪽 기준으로 올린다.
      style={{ transform: "translate(-50%, -100%)" }}
    >
      <svg width="40" height="48" viewBox="0 0 40 48" fill="none">
        <path
          d="M20 47C20 47 35 29.5 35 18.5C35 9.4 28.3 2 20 2C11.7 2 5 9.4 5 18.5C5 29.5 20 47 20 47Z"
          fill="var(--accent)"
          stroke="var(--map-marker-halo)"
          strokeWidth="2.5"
        />
        <circle cx="20" cy="18" r="5.5" fill="var(--map-marker-halo)" />
      </svg>
    </div>
  );
}

export function StepLocation({
  location,
  address,
  inService,
  knownCellIds,
  onChange,
}: {
  location: LatLng | null;
  address: string | null;
  inService: boolean;
  /** 실제 격자가 존재하는 셀 ID 집합 — 서비스 범위 판정의 근거 */
  knownCellIds: ReadonlySet<string>;
  onChange: (next: { location: LatLng; address: string | null; inService: boolean }) => void;
}) {
  const controlsRef = useRef<MapControls | null>(null);
  const [resolving, setResolving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  /** 늦게 도착한 역지오코딩 응답이 최신 위치를 덮어쓰지 않게 한다. */
  const runRef = useRef(0);
  const initialRef = useRef(location);
  /** 마지막으로 확정된 지점. 격자가 늦게 도착했을 때 다시 판정하려고 붙든다. */
  const pointRef = useRef<LatLng | null>(location);

  // 부모가 인라인 화살표로 넘기므로 매 렌더 새 함수다. effect 의존성에 넣지 않는다.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  /** 좌표 하나를 판정하고 주소까지 채운다. */
  function evaluate(point: LatLng, cellIds: ReadonlySet<string>) {
    pointRef.current = point;
    const run = (runRef.current += 1);
    const within = isServiceArea(point, cellIds);

    // 주소를 받기 전에 좌표부터 확정한다. 주소는 부가 정보다.
    onChangeRef.current({ location: point, address: null, inService: within });
    if (!within) return;

    setResolving(true);
    void reverseGeocode(point.lat, point.lng).then((label) => {
      // 더 최신 지점이 생겼으면 버린다. resolving도 그쪽이 관리한다.
      if (run !== runRef.current) return;
      setResolving(false);
      onChangeRef.current({ location: point, address: label, inService: within });
    });
  }

  /** 지도가 멈추면 그 중심을 제보 위치로 삼는다 (§10.7 — 이동 중에는 조회하지 않는다). */
  function onIdle(viewport: { center: LatLng }) {
    evaluate(viewport.center, knownCellIds);
  }

  /*
   * 격자 목록은 네트워크로 온다. 지도의 첫 `idle`이 그보다 먼저 오면
   * `isServiceArea()`가 빈 집합으로 판정해 **성남시청조차 "시 밖"이 된다.**
   * 지도를 움직이지 않는 한 다시 판정할 기회가 없어 진행이 영구히 막힌다.
   * 격자가 도착하면 마지막 지점을 다시 판정한다. (F20과 같은 계열의 순서 문제)
   */
  useEffect(() => {
    if (knownCellIds.size === 0) return;
    const point = pointRef.current;
    // 이미 통과한 지점은 건드리지 않는다 — 역지오코딩을 두 번 부르게 된다.
    if (point && !inService) evaluate(point, knownCellIds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [knownCellIds]);

  // ⚠ 이름을 `use…`로 시작하면 ESLint가 훅으로 오해한다. 훅이 아니다.
  async function moveToCurrentPosition() {
    setLocating(true);
    setGeoError(null);
    const result = await getCurrentPosition();
    setLocating(false);

    if (!result.ok || !result.coords) {
      // §9.2 — 원인별로 다른 안내를 준다. "실패했습니다"만으로는 조치할 수 없다.
      const message =
        result.kind === "denied"
          ? "위치 권한이 꺼져 있습니다. 지도를 움직여 직접 지정해 주세요."
          : result.kind === "insecure"
            ? "보안 연결(HTTPS)에서만 현재 위치를 쓸 수 있습니다. 지도를 움직여 지정해 주세요."
            : result.kind === "unsupported"
              ? "이 브라우저에서는 현재 위치를 쓸 수 없습니다. 지도를 움직여 지정해 주세요."
              : "위치를 확인하지 못했습니다. 지도를 움직여 직접 지정해 주세요.";
      setGeoError(message);
      return;
    }
    // 지도를 옮기면 idle이 발생해 onIdle이 위치를 확정한다.
    controlsRef.current?.panTo(result.coords.lat, result.coords.lng);
  }

  // 지도를 못 쓰는 환경에서도 좌표는 확정되어 있어야 한다.
  useEffect(() => {
    if (NAVER_MAP_KEY_ID || location === null) return;
    evaluate(location, knownCellIds);
    // 최초 1회만. 지도 없이 좌표를 바꿀 수단이 없다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="flex flex-col gap-4">
      <div
        className="relative h-80 w-full overflow-hidden rounded-[10px]"
        style={{ backgroundColor: "var(--map-canvas)", border: "1px solid var(--border)" }}
      >
        {NAVER_MAP_KEY_ID ? (
          <>
            <NaverMap
              ariaLabel="제보 지점을 고르는 지도"
              cells={[]}
              night={false}
              selectedId={null}
              onSelect={() => undefined}
              onIdle={onIdle}
              onControls={(controls) => {
                controlsRef.current = controls;
              }}
              {...(initialRef.current ? { initialCenter: initialRef.current } : {})}
              initialZoom={17}
            />
            <CenterPin />
          </>
        ) : (
          <div className="flex h-full items-center justify-center px-4 text-center">
            <p className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
              지도를 불러올 수 없습니다. 현재 위치 버튼으로 지점을 지정해 주세요.
            </p>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          onClick={() => void moveToCurrentPosition()}
          loading={locating}
          startIcon={<CrosshairIcon size={18} />}
        >
          현재 위치로
        </Button>
        <p className="text-caption" style={{ color: "var(--muted-foreground)" }}>
          지도를 움직여 핀을 제보할 지점에 맞춰 주세요.
        </p>
      </div>

      {geoError ? (
        <p role="alert" className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
          {geoError}
        </p>
      ) : null}

      {/* 확정된 지점 — 주소는 부가 정보이므로 실패해도 좌표로 대체한다 (§9.4) */}
      <div
        className="flex flex-col gap-1 rounded-[10px] p-4"
        style={{ backgroundColor: "var(--muted)" }}
        aria-live="polite"
      >
        <p className="text-label" style={{ color: "var(--muted-foreground)" }}>
          제보 지점
        </p>
        {location === null ? (
          <p className="text-body">지도를 움직여 위치를 지정해 주세요.</p>
        ) : (
          <>
            <p className="text-body font-semibold">
              {resolving ? "주소를 확인하는 중입니다…" : (address ?? "주소를 찾을 수 없습니다")}
            </p>
            <p className="text-caption num" style={{ color: "var(--muted-foreground)" }}>
              {location.lat.toFixed(5)}, {location.lng.toFixed(5)}
            </p>
          </>
        )}
      </div>

      {/* §5.4 — 성남시 밖이면 진행 차단. 버튼 disabled는 report.tsx가 처리한다 */}
      {location !== null && !inService ? (
        <p
          role="alert"
          className="text-body-sm flex items-start gap-2 rounded-[10px] p-3"
          style={{ backgroundColor: "var(--badge-danger-bg)", color: "var(--badge-danger-fg)" }}
        >
          <WarningIcon size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          성남시 내 지점만 제보할 수 있습니다.
        </p>
      ) : null}
    </div>
  );
}
