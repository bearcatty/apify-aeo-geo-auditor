# Bulk AEO / GEO / llms.txt & Security Perimeter Auditor

Zero-proxy, zero-Playwright Apify Actor built for SEO and GEO agencies to audit 1 to 500 client websites in seconds using Node 20 native `fetch`. Runs comfortably inside 128 MB to 256 MB of memory.

## Scoring Rubric (0 to 100 Points)

Each URL is scored across four 25-point dimensions and returns a prioritized `fixes[]` list (`P0`, `P1`, `P2`):

1. **AI Crawler Access (`robots.txt`, 25 pts)**:
   - Checks root access for `OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `ClaudeBot`, and `Google-Extended` (4 pts each, 20 pts max).
   - Verifies `Sitemap:` directive declaration in `/robots.txt` (5 pts).
2. **AI Discovery Files (`/llms.txt` & `/agents.md`, 25 pts)**:
   - Verifies HTTP 200 and rejects HTML soft-404 responses.
   - Scores `/llms.txt` presence (15 pts), structured links (4 pts), freshness date (3 pts), and `/agents.md` presence (3 pts).
3. **Structured Data & GEO Signals (25 pts)**:
   - Parses `<script type="application/ld+json">` blocks for `Organization`, `FAQPage`, `Product`, `Dataset`, and `SoftwareApplication`, plus `sameAs` authority links.
   - Verifies `<link rel="canonical">` and HTTP 200 XML `sitemap.xml`.
4. **Security Perimeter (25 pts)**:
   - Checks `Strict-Transport-Security` (including `preload`), `Content-Security-Policy`, `X-Frame-Options` (or CSP `frame-ancestors`), and `Permissions-Policy`.
   - Runs a passive, non-intrusive check for exposed `/.git/HEAD` (flagged only when HTTP 200 body matches `ref: refs/`).

## Input Parameters

| Field | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `urls` | string[] | 3 sample URLs | List of 1 to 500 website URLs to audit. |
| `concurrency` | integer | `5` | Concurrent site audits (`1` to `20`). |
| `timeoutMs` | integer | `10000` | Per-request timeout in milliseconds (`2000` to `30000`). |
| `userAgent` | string | `AEO-GEO-Auditor/1.0 ...` | Polite User-Agent header sent with requests. |

## Pay-per-Event Pricing

| Event | Price (USD) | Trigger |
| :--- | :--- | :--- |
| `url_audited` | `$0.01` | Charged once per audited website URL (`100` client sites = `$1.00`). |

## Example Output

```json
{
  "url": "https://cloudmarketdb.com/",
  "http_status": 200,
  "score": 97,
  "grade": "A",
  "subscores": {
    "ai_crawlers": 25,
    "ai_discovery": 22,
    "structured_data_geo": 25,
    "security_perimeter": 25
  },
  "fixes": [
    {
      "priority": "P2",
      "area": "ai_discovery",
      "message": "Publish /agents.md with machine-readable instructions or read-only JSON/MCP endpoints."
    }
  ],
  "audited_at_utc": "2026-12-25T05:57:18.000Z"
}
```

## Local Development & Verification

```bash
npm install
npm test
```

## License

MIT
