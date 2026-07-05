# Sakha Proxy Worker

Cloudflare Worker that forwards validated Sakha static-page chat requests to Groq without exposing `GROQ_API_KEY` in the browser.

## Configure

Required secret:

```bash
wrangler secret put GROQ_API_KEY
```

Optional environment variables:

- `ALLOWED_ORIGINS`: comma-separated extra origins for local development or preview builds. Production allows `https://annapurnaagenticsolutions.github.io` by default.
- `UPSTREAM_TIMEOUT_MS`: Groq request timeout. Defaults to `20000`, bounded to `1000-60000`.

Example local development value:

```toml
[vars]
ALLOWED_ORIGINS = "http://localhost:8080,http://127.0.0.1:8080"
UPSTREAM_TIMEOUT_MS = "20000"
```

Do not commit development origins into the default production allowlist.

## Deploy

```bash
wrangler deploy
```

## Validate

```bash
npm run check
```

The check script parses the Worker and runs local smoke tests for CORS, validation, body-size enforcement, upstream timeout handling, and preflight behavior.

## Security Controls

- Allows the Sakha GitHub Pages origin by default.
- Allows local/preview origins only through explicit `ALLOWED_ORIGINS` configuration.
- Accepts only `POST` JSON requests and `OPTIONS` preflights.
- Allows only the configured Groq model.
- Enforces bounded body reading even when `Content-Length` is absent.
- Enforces message count, message size, temperature, and max token bounds.
- Adds upstream timeout handling and structured timeout/fetch-failure logs without logging chat content.
- Streams Groq responses back to the browser.
- Returns `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, and `X-Content-Type-Options: nosniff`.
