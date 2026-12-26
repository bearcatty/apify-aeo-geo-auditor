import assert from 'node:assert/strict';
import { auditUrls } from './auditor.js';

const TARGETS = [
  'https://cloudmarketdb.com',
  'https://tourpricedb.com',
  'https://supplyradar.bearcatty.workers.dev',
];

async function main() {
  const results = await auditUrls(TARGETS, { concurrency: 3, timeoutMs: 10000 });
  assert.equal(results.length, TARGETS.length, 'Expected one result per target URL');

  for (const r of results) {
    assert.equal(r.http_status, 200, `Expected HTTP 200 for ${r.url}, got ${r.http_status}`);
    assert.ok(r.score >= 0 && r.score <= 100, `Score out of range for ${r.url}: ${r.score}`);
    const sum =
      r.subscores.ai_crawlers +
      r.subscores.ai_discovery +
      r.subscores.structured_data_geo +
      r.subscores.security_perimeter;
    assert.equal(sum, r.score, `Subscore sum mismatch for ${r.url}`);
  }

  const compact = results.map((r) => ({
    url: r.url,
    http_status: r.http_status,
    score: r.score,
    grade: r.grade,
    subscores: r.subscores,
    robots_bots: r.details.robots_txt.bots,
    llms_txt: r.details.ai_discovery.llms_txt,
    agents_md: r.details.ai_discovery.agents_md,
    schema_types: r.details.structured_data_geo.schema_types,
    has_same_as: r.details.structured_data_geo.has_same_as,
    canonical: r.details.structured_data_geo.canonical,
    sitemap_ok: r.details.structured_data_geo.sitemap_ok,
    security: r.details.security_perimeter,
    top_fixes: r.fixes.slice(0, 3),
  }));

  console.log(JSON.stringify({ ok: true, results: compact }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
