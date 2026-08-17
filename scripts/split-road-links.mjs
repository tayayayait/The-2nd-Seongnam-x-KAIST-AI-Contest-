/**
 * road-links.sql을 Supabase SQL Editor에서 실행 가능한 크기(약 4,000~5,000행)로 분할한다.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const RAW_SQL = "scripts/out/road-links.sql";
const OUT_DIR = "scripts/out/parts";

mkdirSync(OUT_DIR, { recursive: true });

const content = readFileSync(RAW_SQL, "utf8");
// "insert into public.road_link (link_id, name, highway, geom) values" 아래의 행들을 파싱
const match = content.match(/insert into public\.road_link[^\n]+\n([\s\S]+?);\s*COMMIT;/i);
if (!match) {
  console.error("road-links.sql 형식을 파싱하지 못했습니다.");
  process.exit(1);
}

const valueRows = match[1].split(/,\n(?=\()/);
console.log(`전체 도로 링크 행: ${valueRows.length}개`);

const CHUNK_SIZE = 5000;
const totalParts = Math.ceil(valueRows.length / CHUNK_SIZE);

for (let i = 0; i < totalParts; i++) {
  const chunk = valueRows.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
  const partNum = i + 1;
  const isFirst = partNum === 1;

  const sql = [
    `-- 성남시 도로 링크 파트 ${partNum}/${totalParts} (${chunk.length}건)`,
    `BEGIN;`,
    isFirst ? `truncate public.road_link;` : `-- (추가 적재)`,
    `insert into public.road_link (link_id, name, highway, geom) values`,
    chunk.join(",\n") + ";",
    `COMMIT;`,
    "",
  ].join("\n");

  const partPath = resolve(OUT_DIR, `road-links-part${partNum}.sql`);
  writeFileSync(partPath, sql, "utf8");
  console.log(`✓ ${partPath} (${(Buffer.byteLength(sql) / 1024 / 1024).toFixed(2)}MB) 생성 완료`);
}
