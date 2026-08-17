/**
 * 최초 진입 온보딩 — 상세서 §6.1, §9.2
 *
 * 순서:
 *   첫 방문? → 위치 목적 고지 모달 → [나중에] / [위치 허용]
 *   허용 → 브라우저 권한 요청 → 성공: 현재 위치 / 거부: 성남시청 + 토스트
 *
 * **위치 좌표는 메모리에만 둔다** (§7.1). 이동 이력을 저장하지 않는다는 것이
 * 모달 문구의 약속이므로 코드로도 지킨다.
 */
import { useEffect, useState } from "react";

import { Modal, toast } from "@/components/base";
import { getCurrentPosition, isInBoundingBox, type LatLng } from "@/lib/geo";
import { readStore, SW_KEYS, writeStore } from "@/lib/storage-keys";

export function useOnboarding(onLocated: (coords: LatLng) => void) {
  const [askOpen, setAskOpen] = useState(false);

  useEffect(() => {
    // 온보딩은 1회만 (§6.1)
    if (readStore(SW_KEYS.onboarded) === "1") return;
    setAskOpen(true);
  }, []);

  function finish() {
    writeStore(SW_KEYS.onboarded, "1");
    setAskOpen(false);
  }

  async function allow() {
    finish();
    const result = await getCurrentPosition();

    if (result.ok && result.coords) {
      // §9.2 — 성남시 밖이면 안내하고 기준점을 유지한다
      if (!isInBoundingBox(result.coords)) {
        toast.info("현재 성남시 밖에 계십니다. 성남시 지역만 조회할 수 있습니다.");
        return;
      }
      onLocated(result.coords);
      return;
    }

    // §9.2 표의 문구를 그대로 쓴다
    if (result.kind === "denied") {
      toast.warning(
        "위치 권한이 없어 성남시청을 기준으로 표시합니다.",
        "브라우저 설정에서 변경할 수 있습니다.",
      );
    } else if (result.kind === "timeout") {
      toast.warning("현재 위치를 확인하지 못했습니다.");
    }
    // unsupported / insecure는 위치 버튼 자체를 숨기는 것으로 처리한다.
  }

  const modal = (
    <Modal
      open={askOpen}
      onOpenChange={(open) => {
        if (!open) finish();
      }}
      title="위치 정보가 필요합니다"
      cancelLabel="나중에"
      confirm={{ label: "위치 허용", onClick: () => void allow() }}
    >
      가까운 위험 구간을 보여드리기 위해 위치 정보가 필요합니다. 이동 경로는 저장되지 않습니다.
    </Modal>
  );

  return { modal };
}
