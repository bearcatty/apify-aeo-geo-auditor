import { Actor } from 'apify';
import { auditUrls } from './auditor.js';

async function safeCharge(eventName, count = 1) {
  try {
    if (typeof Actor.charge === 'function') {
      await Actor.charge({ eventName, count });
    }
  } catch (err) {
    console.log(`[PPE] Skipping charge (${eventName} x${count}) in local/non-PPE runtime: ${err?.message || err}`);
  }
}

await Actor.init();

try {
  const input = (await Actor.getInput()) || {};
  const urls = Array.isArray(input.urls) && input.urls.length > 0
    ? input.urls
    : ['https://cloudmarketdb.com', 'https://tourpricedb.com', 'https://supplyradar.bearcatty.workers.dev'];

  const results = await auditUrls(urls, {
    concurrency: input.concurrency ?? 5,
    timeoutMs: input.timeoutMs ?? 10000,
    userAgent: input.userAgent,
  });

  if (results.length > 0) {
    await safeCharge('url_audited', results.length);
    await Actor.pushData(results);
  }

  const summary = {
    audited_count: results.length,
    average_score: results.length
      ? Math.round((results.reduce((acc, r) => acc + (r.score || 0), 0) / results.length) * 10) / 10
      : 0,
    results: results.map((r) => ({
      url: r.url,
      score: r.score,
      grade: r.grade,
      subscores: r.subscores,
      fix_count: r.fixes.length,
    })),
  };

  await Actor.setValue('OUTPUT', summary);
  console.log(`[AEO-GEO-Auditor] Audited ${results.length} URLs (avg score: ${summary.average_score}/100)`);
} finally {
  await Actor.exit();
}
