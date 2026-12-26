const AI_BOTS = [
  'OAI-SearchBot',
  'ChatGPT-User',
  'PerplexityBot',
  'ClaudeBot',
  'Google-Extended',
];

const TARGET_SCHEMAS = [
  'Organization',
  'FAQPage',
  'Product',
  'Dataset',
  'SoftwareApplication',
];

const DEFAULT_USER_AGENT = 'AEO-GEO-Auditor/1.0 (+https://github.com/bearcatty/apify-aeo-geo-auditor)';

export function normalizeUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(withProto);
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

async function safeFetch(url, { timeoutMs = 10000, userAgent = DEFAULT_USER_AGENT, accept = '*/*' } = {}) {
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': userAgent,
        Accept: accept,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    const headers = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    return {
      ok: res.ok,
      status: res.status,
      finalUrl: res.url,
      headers,
      text,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      finalUrl: url,
      headers: {},
      text: '',
      error: err?.name === 'TimeoutError' ? `Timeout after ${timeoutMs}ms` : String(err?.message || err),
    };
  }
}

function parseRobotsTxt(text) {
  const groups = [];
  const sitemaps = [];
  let currentAgents = [];
  let currentRules = [];
  let seenRule = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();

    if (key === 'sitemap') {
      if (val) sitemaps.push(val);
      continue;
    }

    if (key === 'user-agent') {
      if (seenRule && currentAgents.length > 0) {
        groups.push({ agents: currentAgents, rules: currentRules });
        currentAgents = [];
        currentRules = [];
        seenRule = false;
      }
      if (val) currentAgents.push(val.toLowerCase());
    } else if (key === 'allow' || key === 'disallow') {
      seenRule = true;
      currentRules.push({ type: key, path: val });
    }
  }

  if (currentAgents.length > 0) {
    groups.push({ agents: currentAgents, rules: currentRules });
  }

  return { groups, sitemaps };
}

function isBotAllowedRoot(parsed, botName) {
  const target = botName.toLowerCase();
  const specific = parsed.groups.filter((g) => g.agents.includes(target));
  const wildcard = parsed.groups.filter((g) => g.agents.includes('*'));
  const matched = specific.length > 0 ? specific : wildcard;

  if (matched.length === 0) return true;

  let bestAllow = -1;
  let bestDisallow = -1;

  for (const group of matched) {
    for (const rule of group.rules) {
      if (!rule.path) continue;
      if (rule.path === '/' || rule.path === '/*') {
        if (rule.type === 'allow') bestAllow = Math.max(bestAllow, rule.path.length);
        if (rule.type === 'disallow') bestDisallow = Math.max(bestDisallow, rule.path.length);
      }
    }
  }

  if (bestDisallow === -1) return true;
  return bestAllow >= bestDisallow;
}

function isLikelyHtml(headers, text) {
  const ct = (headers['content-type'] || '').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml')) return true;
  const head = text.trimStart().slice(0, 200).toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html') || head.includes('<head>');
}

function inspectDiscoveryFile(res) {
  if (!res.ok || res.status !== 200) {
    return { present: false, status: res.status, soft404: false, bytes: 0, hasLinks: false, hasDate: false };
  }
  const soft404 = isLikelyHtml(res.headers, res.text);
  const bytes = Buffer.byteLength(res.text || '', 'utf8');
  if (soft404 || bytes < 20) {
    return { present: false, status: res.status, soft404, bytes, hasLinks: false, hasDate: false };
  }
  const hasLinks = /https?:\/\/[^\s)]+|\[[^\]]+\]\([^)]+\)/.test(res.text);
  const hasDate = /\b20\d{2}-\d{2}-\d{2}\b/.test(res.text) || /\b(?:updated|last[- ]updated|verified)\b/i.test(res.text);
  return { present: true, status: res.status, soft404: false, bytes, hasLinks, hasDate };
}

function extractJsonLd(html) {
  const regex = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  const types = new Set();
  let hasSameAs = false;
  let blockCount = 0;

  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (node['@type']) {
      const tList = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
      for (const t of tList) {
        if (typeof t === 'string') types.add(t.trim());
      }
    }
    if (node.sameAs) {
      if (Array.isArray(node.sameAs) && node.sameAs.length > 0) hasSameAs = true;
      else if (typeof node.sameAs === 'string' && node.sameAs.trim().length > 0) hasSameAs = true;
    }
    if (Array.isArray(node['@graph'])) walk(node['@graph']);
  }

  let match;
  while ((match = regex.exec(html)) !== null) {
    const raw = match[1].trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      blockCount += 1;
      walk(parsed);
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  return {
    blockCount,
    types: Array.from(types),
    matchedTargetTypes: TARGET_SCHEMAS.filter((t) => types.has(t)),
    hasSameAs,
  };
}

function extractCanonical(html) {
  const linkTags = html.match(/<link\b[^>]*>/gi) || [];
  for (const tag of linkTags) {
    if (/\brel=["']?canonical["']?/i.test(tag)) {
      const hrefMatch = tag.match(/\bhref=["']([^"']+)["']/i);
      if (hrefMatch && hrefMatch[1]) return hrefMatch[1].trim();
    }
  }
  return null;
}

export async function auditSingleUrl(rawUrl, options = {}) {
  const normalized = normalizeUrl(rawUrl);
  if (!normalized) {
    return {
      url: rawUrl,
      error: 'Invalid URL',
      score: 0,
      subscores: { ai_crawlers: 0, ai_discovery: 0, structured_data_geo: 0, security_perimeter: 0 },
      fixes: [{ priority: 'P0', area: 'input', message: `Provide a valid http(s) URL instead of "${rawUrl}".` }],
      audited_at_utc: new Date().toISOString(),
    };
  }

  const origin = new URL(normalized).origin;
  const fetchOpts = {
    timeoutMs: options.timeoutMs || 10000,
    userAgent: options.userAgent || DEFAULT_USER_AGENT,
  };

  // Fetch homepage, robots.txt, llms.txt, agents.md, and passive /.git/HEAD concurrently
  const [homeRes, robotsRes, llmsRes, agentsRes, gitRes] = await Promise.all([
    safeFetch(normalized, { ...fetchOpts, accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }),
    safeFetch(`${origin}/robots.txt`, { ...fetchOpts, accept: 'text/plain,*/*;q=0.5' }),
    safeFetch(`${origin}/llms.txt`, { ...fetchOpts, accept: 'text/plain,text/markdown,*/*;q=0.5' }),
    safeFetch(`${origin}/agents.md`, { ...fetchOpts, accept: 'text/markdown,text/plain,*/*;q=0.5' }),
    safeFetch(`${origin}/.git/HEAD`, { ...fetchOpts, accept: 'text/plain,*/*;q=0.5' }),
  ]);

  const fixes = [];

  // 1. AI Crawler Access (25 pts)
  const robotsPresent = robotsRes.ok && robotsRes.status === 200 && !isLikelyHtml(robotsRes.headers, robotsRes.text);
  const parsedRobots = robotsPresent ? parseRobotsTxt(robotsRes.text) : { groups: [], sitemaps: [] };
  const botPermissions = {};
  let crawlerScore = 0;

  for (const bot of AI_BOTS) {
    const allowed = isBotAllowedRoot(parsedRobots, bot);
    botPermissions[bot] = allowed ? 'allowed' : 'blocked';
    if (allowed) {
      crawlerScore += 4;
    } else {
      fixes.push({
        priority: 'P1',
        area: 'ai_crawlers',
        message: `Unblock ${bot} in /robots.txt so AI search engines can index and cite your pages.`,
      });
    }
  }

  const hasRobotsSitemap = parsedRobots.sitemaps.length > 0;
  if (hasRobotsSitemap) {
    crawlerScore += 5;
  } else {
    fixes.push({
      priority: 'P1',
      area: 'ai_crawlers',
      message: `Add a Sitemap: ${origin}/sitemap.xml directive to /robots.txt.`,
    });
  }

  // 2. AI Discovery Files (25 pts)
  const llms = inspectDiscoveryFile(llmsRes);
  const agents = inspectDiscoveryFile(agentsRes);
  let discoveryScore = 0;

  if (llms.present) {
    discoveryScore += 15;
    if (llms.hasLinks) discoveryScore += 4;
    else {
      fixes.push({
        priority: 'P2',
        area: 'ai_discovery',
        message: 'Add structured markdown links to key pages and data endpoints inside /llms.txt.',
      });
    }
    if (llms.hasDate) discoveryScore += 3;
    else {
      fixes.push({
        priority: 'P2',
        area: 'ai_discovery',
        message: 'Include a YYYY-MM-DD freshness/verified date in /llms.txt for AI citation trust.',
      });
    }
  } else {
    fixes.push({
      priority: 'P1',
      area: 'ai_discovery',
      message: 'Publish a plain-text /llms.txt file summarizing core pages, pricing/specs, and canonical URLs.',
    });
  }

  if (agents.present) {
    discoveryScore += 3;
  } else {
    fixes.push({
      priority: 'P2',
      area: 'ai_discovery',
      message: 'Publish /agents.md with machine-readable instructions or read-only JSON/MCP endpoints.',
    });
  }

  // 3. Structured Data & GEO Signals (25 pts)
  const sitemapTarget = parsedRobots.sitemaps[0] || `${origin}/sitemap.xml`;
  const sitemapRes = await safeFetch(sitemapTarget, { ...fetchOpts, accept: 'application/xml,text/xml,*/*;q=0.5' });
  const sitemapOk =
    sitemapRes.ok &&
    sitemapRes.status === 200 &&
    !isLikelyHtml(sitemapRes.headers, sitemapRes.text) &&
    /<(?:urlset|sitemapindex)\b/i.test(sitemapRes.text);

  const jsonLd = homeRes.ok ? extractJsonLd(homeRes.text) : { blockCount: 0, types: [], matchedTargetTypes: [], hasSameAs: false };
  const canonical = homeRes.ok ? extractCanonical(homeRes.text) : null;

  let geoScore = 0;
  if (jsonLd.blockCount > 0) {
    geoScore += 5;
  } else {
    fixes.push({
      priority: 'P1',
      area: 'structured_data_geo',
      message: 'Add valid <script type="application/ld+json"> structured data to the homepage.',
    });
  }

  if (jsonLd.matchedTargetTypes.length >= 2) {
    geoScore += 6;
  } else if (jsonLd.matchedTargetTypes.length === 1) {
    geoScore += 4;
    fixes.push({
      priority: 'P2',
      area: 'structured_data_geo',
      message: 'Expand JSON-LD schemas with FAQPage, Dataset, Product, or SoftwareApplication alongside Organization.',
    });
  } else {
    fixes.push({
      priority: 'P1',
      area: 'structured_data_geo',
      message: 'Include Organization, FAQPage, Product, Dataset, or SoftwareApplication JSON-LD schema.',
    });
  }

  if (jsonLd.hasSameAs) {
    geoScore += 4;
  } else {
    fixes.push({
      priority: 'P2',
      area: 'structured_data_geo',
      message: 'Add Organization.sameAs links (GitHub, X, LinkedIn, official docs) in JSON-LD to strengthen entity authority.',
    });
  }

  if (canonical) {
    geoScore += 5;
  } else {
    fixes.push({
      priority: 'P1',
      area: 'structured_data_geo',
      message: 'Add a <link rel="canonical"> tag to prevent duplicate-URL citation dilution.',
    });
  }

  if (sitemapOk) {
    geoScore += 5;
  } else {
    fixes.push({
      priority: 'P1',
      area: 'structured_data_geo',
      message: `Ensure ${sitemapTarget} returns HTTP 200 with valid XML (<urlset> or <sitemapindex>).`,
    });
  }

  // 4. Security Perimeter (25 pts)
  const h = homeRes.headers;
  const hsts = h['strict-transport-security'] || '';
  const hasHsts = Boolean(hsts);
  const hasHstsPreload = /\bpreload\b/i.test(hsts);
  const hasCsp = Boolean(h['content-security-policy']);
  const hasXfo = Boolean(h['x-frame-options']) || /frame-ancestors/i.test(h['content-security-policy'] || '');
  const hasPermissionsPolicy = Boolean(h['permissions-policy']);
  const gitHeadExposed = gitRes.status === 200 && /^ref:\s*refs\//m.test(gitRes.text);

  let securityScore = 0;
  if (hasHsts) {
    securityScore += 4;
    if (hasHstsPreload) securityScore += 2;
    else {
      fixes.push({
        priority: 'P2',
        area: 'security_perimeter',
        message: 'Add includeSubDomains; preload to Strict-Transport-Security header.',
      });
    }
  } else {
    fixes.push({
      priority: 'P1',
      area: 'security_perimeter',
      message: 'Enable Strict-Transport-Security (max-age=31536000; includeSubDomains; preload).',
    });
  }

  if (hasCsp) securityScore += 5;
  else {
    fixes.push({
      priority: 'P1',
      area: 'security_perimeter',
      message: 'Add a Content-Security-Policy header to harden against XSS and script injection.',
    });
  }

  if (hasXfo) securityScore += 4;
  else {
    fixes.push({
      priority: 'P2',
      area: 'security_perimeter',
      message: 'Set X-Frame-Options: DENY (or CSP frame-ancestors) to prevent clickjacking.',
    });
  }

  if (hasPermissionsPolicy) securityScore += 4;
  else {
    fixes.push({
      priority: 'P2',
      area: 'security_perimeter',
      message: 'Add a Permissions-Policy header disabling unused browser APIs (camera, microphone, geolocation).',
    });
  }

  if (!gitHeadExposed) {
    securityScore += 6;
  } else {
    fixes.push({
      priority: 'P0',
      area: 'security_perimeter',
      message: 'CRITICAL: /.git/HEAD is publicly accessible (HTTP 200 with ref: refs/). Block /.git/* at the web server or CDN edge immediately.',
    });
  }

  const totalScore = crawlerScore + discoveryScore + geoScore + securityScore;
  const priorityOrder = { P0: 0, P1: 1, P2: 2 };
  fixes.sort((a, b) => (priorityOrder[a.priority] ?? 9) - (priorityOrder[b.priority] ?? 9));

  return {
    url: normalized,
    final_url: homeRes.finalUrl || normalized,
    http_status: homeRes.status,
    fetch_error: homeRes.error,
    score: totalScore,
    grade: totalScore >= 90 ? 'A' : totalScore >= 75 ? 'B' : totalScore >= 60 ? 'C' : totalScore >= 40 ? 'D' : 'F',
    subscores: {
      ai_crawlers: crawlerScore,
      ai_discovery: discoveryScore,
      structured_data_geo: geoScore,
      security_perimeter: securityScore,
    },
    details: {
      robots_txt: {
        present: robotsPresent,
        status: robotsRes.status,
        sitemaps: parsedRobots.sitemaps,
        bots: botPermissions,
      },
      ai_discovery: {
        llms_txt: llms,
        agents_md: agents,
      },
      structured_data_geo: {
        json_ld_blocks: jsonLd.blockCount,
        schema_types: jsonLd.types,
        matched_target_types: jsonLd.matchedTargetTypes,
        has_same_as: jsonLd.hasSameAs,
        canonical,
        sitemap_url: sitemapTarget,
        sitemap_ok: sitemapOk,
        sitemap_status: sitemapRes.status,
      },
      security_perimeter: {
        hsts: hasHsts,
        hsts_preload: hasHstsPreload,
        csp: hasCsp,
        x_frame_options: hasXfo,
        permissions_policy: hasPermissionsPolicy,
        git_head_exposed: gitHeadExposed,
      },
    },
    fixes,
    audited_at_utc: new Date().toISOString(),
  };
}

export async function auditUrls(urls = [], options = {}) {
  const list = Array.isArray(urls) ? urls.slice(0, 500) : [];
  const concurrency = Math.max(1, Math.min(20, Number.parseInt(options.concurrency, 10) || 5));
  const results = new Array(list.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const idx = nextIndex;
      nextIndex += 1;
      if (idx >= list.length) break;
      results[idx] = await auditSingleUrl(list[idx], options);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, list.length) }, () => worker());
  await Promise.all(workers);
  return results;
}
