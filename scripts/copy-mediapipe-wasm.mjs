/**
 * MediaPipe WASM 자산을 public/으로 복사한다 — 상세서 §5.4, 구현설계서 §6.1
 *
 * 왜 CDN을 쓰지 않는가:
 *   얼굴 블러는 "원본이 기기 밖으로 나가지 않는다"는 약속을 지키는 장치다.
 *   그 장치를 외부 CDN에서 받아 오면 CDN 장애·차단 시 제보가 통째로 막히고,
 *   심사에서 "기기 내 처리"라고 설명하기도 어색해진다. 전부 셀프호스팅한다.
 *
 * `bun install`로 node_modules가 다시 깔리면 이 스크립트를 다시 실행한다.
 *   node scripts/copy-mediapipe-wasm.mjs
 */
import { cp, mkdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
const dest = join(root, "public", "mediapipe", "wasm");

/*
 * FilesetResolver가 브라우저 SIMD 지원 여부를 보고 둘 중 하나를 고른다.
 * `_module_` 변형은 다른 로더용이라 옮기지 않는다 (11MB를 아낀다).
 */
const FILES = [
  "vision_wasm_internal.js",
  "vision_wasm_internal.wasm",
  "vision_wasm_nosimd_internal.js",
  "vision_wasm_nosimd_internal.wasm",
];

await mkdir(dest, { recursive: true });

let total = 0;
for (const name of FILES) {
  const from = join(src, name);
  const to = join(dest, name);
  await cp(from, to);
  total += (await stat(to)).size;
  console.log(`  ${name}`);
}

console.log(
  `\nMediaPipe WASM ${FILES.length}개 복사 완료 → public/mediapipe/wasm (${(total / 1024 / 1024).toFixed(1)}MB)`,
);
