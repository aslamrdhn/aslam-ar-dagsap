# Security Summary

**Reviewed Files**: 22
**Issues Resolved**: 16

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Outbound URL Allowlist | `src/edge/apiHandler.ts` & `server.ts` | 71, 80 | User-supplied URLs matching arbitrary `*.googleusercontent.com` subdomains were allowed on the initial request hop in the Edge handler, and redirect hops matched broad subdomains. | High | Fixed | Restricted `script.googleusercontent.com` and `doc-*.googleusercontent.com` strictly to redirect hops (`hop > 0`) in both Express and Cloudflare Worker handlers. |
| Unbounded Payload Parsing | `src/edge/apiHandler.ts` & `server.ts` | 970, 976 | `POST /api/segari/analyze` in the Edge handler lacked a 12 MB request-size cap before JSON parsing, and Express returned HTML error pages on oversized/malformed JSON payloads. | Medium | Fixed | Added a 12 MB byte-length guard in `src/edge/apiHandler.ts` and a structured JSON error middleware for `/api/*` in `server.ts`. |
| Unbounded External Network Calls | `server.ts` & `src/edge/apiHandler.ts` | 73, 71 | Outbound fetches to Google Sheets and Google Apps Script had no timeout, risking indefinite request hangs. | Medium | Fixed | Added `fetchWithTimeout` (20-second `AbortController` timeout) across all outbound Google Sheets and Apps Script requests. |
| Unhandled URI Decode Crash | `src/components/MasterSettingsModule.tsx` | 440 | `decodeURIComponent(webAppUrlInput)` ran unguarded during render; any malformed `%` sequence threw `URIError` and crashed the UI. | Medium | Fixed | Wrapped `decodeURIComponent` in a safe `try/catch` block. |
| File Upload Validation | `src/components/MasterSettingsModule.tsx` & `src/utils/segariPackager.ts` | 370, 242 | Company logo uploads lacked MIME/size validation (risking `localStorage` overflow), and Segari file uploads lacked a per-file size limit and true image magic-byte detection. | Medium | Fixed | Enforced `image/*` + 1 MB cap on logo uploads, 25 MB cap on Segari uploads, and JPEG/PNG magic-byte inspection with canvas PNG fallback. |
| PDF Worker Resource Leak | `src/utils/segariPackager.ts` | 261 | `loadingTask.promise` ran outside `try/finally`, leaking PDF.js workers if a corrupt or password-protected PDF failed to open. | Low | Fixed | Moved `await loadingTask.promise` inside `try/finally` with guarded `loadingTask.destroy()`. |
| Async State Race Condition | `src/components/TukarFakturOnlineModule.tsx` | 281 | Resetting a batch or editing files while AI Vision was in flight allowed stale AI responses to overwrite or resurrect documents. | Medium | Fixed | Added `batchVersionRef` + `docsRef` and functional state merging so stale responses are discarded and concurrent edits are preserved. |
| Non-JSON Proxy Error Handling | `src/services/sheetsBridge.ts` & `src/components/TukarFakturOnlineModule.tsx` | 601, 302 | Direct `res.json()` calls threw raw `SyntaxError` if an upstream gateway returned HTML (e.g., HTTP 413/502/504). | Low | Fixed | Switched to `res.text()` + guarded `JSON.parse` with clear fallback messages. |
| PDF Layout Overflow | `src/utils/pdfBundler.ts` | 131 | Hardcoded `boxHeight = 440` caused signature lines and footer notes to overflow outside the Tanda Terima border when a chunk had 9–12 invoices. | Low | Fixed | Computed dynamic `boxHeight` from `Math.max(5, chunkInvoices.length)` clamped to A4 page height. |
| Backup Restore & Storage Safety | `src/App.tsx` & `src/components/TukarFakturOnlineModule.tsx` | 514, 732, 95 | Partial JSON backups could wipe nested `printerKalibrasi` defaults, `handleResetDemo` wrote to `localStorage` without `try/catch`, and invalid history timestamps could render `Invalid Date`. | Low | Fixed | Deep-merged `printerKalibrasi` on restore, wrapped storage writes in `try/catch`, validated stored history entries, and added safe timestamp formatting. |
| Redirect Location & Body Type Validation | `server.ts` & `src/edge/apiHandler.ts` | 677, 197 | Malformed HTTP redirect `Location` headers in outbound Google hops were parsed without `try/catch`, and JSON array/primitive bodies (`[]`, `null`) bypassed object property extraction. | Medium | Fixed | Wrapped `new URL(loc, currentUrl)` in `try/catch`, enforced `isPlainObject` checks with HTTP `400` responses across `/api/*` POST routes, and evicted expired sessions on token issuance. |
| Constant-Time Secret Check & Counter Bounds | `apps-script/Code.gs` & `src/components/MasterSettingsModule.tsx` | 24, 215 | `isAuthorized` compared secret keys via plain `===`, `issueNumbers` lacked batch count bounds, and the modal snippet showed an outdated `issueNumbers` signature. | Medium | Fixed | Implemented constant-time XOR string comparison in `isAuthorized`, clamped `kwitansiCount`/`ttCount` to `0..200`, aligned defaults to `879`/`28`, and synced the modal snippet. |
| Encrypted PDF Handling | `src/utils/segariPackager.ts` & `src/utils/pdfBundler.ts` | 433, 662 | Loading encrypted PDFs with `ignoreEncryption: true` or uncloned `Uint8Array` buffers risked blank pages or buffer detachment during PDF merging. | Medium | Fixed | Cloned source bytes before loading and checked `isEncrypted` explicitly to fail fast with a clear user message instead of emitting blank pages. |
| Calendar, Number & Toast/Race Safety | `src/utils/terbilang.ts`, `src/services/sheetsBridge.ts`, `src/App.tsx`, `src/components/GeneratorModule.tsx` | 109, 181, 256, 1000 | Invalid calendar dates (e.g. `31/02/2026`), `NaN` numeric inputs, fast tab-switching races, missing fallback cleanup on single-doc print, and forced `'success'` toast styling masked errors or produced `"NaN"`. | Medium | Fixed | Added `isValidCalendarYmd` & `Number.isFinite` guards, added `sheetsLoadVersionRef` race protection, preserved `'error'` toast types, added a fallback timer on single-print cleanup, and validated PDF upload sizes. |
| Customer Management & JSON Import Safety | `src/components/MasterSettingsModule.tsx` | 419, 976, 1131 | Mobile customer deletion skipped confirmation, JSON backup import lacked file-size capping, and non-default collectors were dropped from the Edit Customer dropdown. | Low | Fixed | Added confirmation buttons on mobile delete, 10 MB cap + `onerror` handler on JSON import, and custom collector preservation in the dropdown. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `server.ts`, `src/edge/apiHandler.ts`, `src/edge/segariAiAnalyzer.ts` | `GEMINI_API_KEY`, `SHEETS_WEBAPP_URL`, and `SHEETS_SECRET_KEY` are read strictly from server/Worker environment bindings and never exposed to client bundles. |
| Outbound Request Validation | `server.ts`, `src/edge/apiHandler.ts` | Only HTTPS URLs on `script.google.com/macros/s/...` and `docs.google.com/spreadsheets/d/...` are accepted on initial requests; redirects are limited to official Google Apps Script redirect hosts with guarded URL resolution. |
| Safe Rendering | `src/components/*.tsx` | Zero raw HTML injection (`dangerouslySetInnerHTML`, `innerHTML`), `eval`, or `window.open`/`window.alert` calls across the codebase. |
| Dependency Security | `package.json`, `bun.lock` | `bun audit` verified 0 vulnerabilities across all installed packages. |
| Apps Script Formula & Secret Safety | `apps-script/Code.gs` | Escapes spreadsheet formula prefixes (`=`, `+`, `-`, `@`), validates `SECRET_KEY` in constant time, bounds counter issuance (`0..200`), and protects sequential counter updates with `LockService`. |

## PoC Verification

### Outbound URL Allowlist Enforcement on Edge API
#### Summary
| Field | Value |
|---|---|
| Issue Type | Overly Broad Outbound Host Allowlist |
| Impact | High |
| Affected File | `src/edge/apiHandler.ts:71-118` |
| Test Scenario | `POST /api/sheets-config` with `{"webAppUrl": "https://attacker.googleusercontent.com/payload"}` and `POST /api/sheets-proxy` with `{"overrideUrl": "http://169.254.169.254/latest/meta-data/"}` |

#### How It Was Fixed
Added an `allowRedirectHost` flag defaulting to `false` on `validateGoogleEndpointUrl`, and narrowed redirect host validation to `script.googleusercontent.com` and `doc-*.googleusercontent.com` strictly when `hop > 0`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request reaches `/api/sheets-config` or `/api/sheets-proxy` in `src/edge/apiHandler.ts` | Input URL enters `validateGoogleEndpointUrl(rawUrl, false)` |
| 2 | `allowRedirectHost` is `false`; host is checked against `ALLOWED_SCRIPT_HOSTS` (`script.google.com`, `docs.google.com`) and HTTPS protocol | Both `attacker.googleusercontent.com` and `http://169.254.169.254/...` fail validation |
| 3 | Handler returns HTTP `400` / `403` JSON error without initiating any outbound `fetch` | **Handled Safely** |

#### Conclusion
**Fix Verified** - User-supplied URLs targeting non-allowlisted or arbitrary `googleusercontent.com` hosts are blocked before any network request is made.

### Edge Payload Size Guard on `/api/segari/analyze`
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Request Size Guard |
| Impact | Medium |
| Affected File | `src/edge/apiHandler.ts:972-1025` |
| Test Scenario | `POST /api/segari/analyze` with `Content-Length: 15000000` (15 MB) or malformed JSON body `{broken` |

#### How It Was Fixed
Added an explicit 12 MB `Content-Length` and UTF-8 byte-length check before JSON parsing, returning HTTP `413` for oversized payloads and HTTP `400` for invalid JSON.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request enters `POST /api/segari/analyze` in `src/edge/apiHandler.ts` | `Content-Length` header and raw body byte size are checked against `MAX_ANALYZE_BODY_BYTES` (12 MB) |
| 2 | Oversized payload exceeds limit or malformed JSON fails `JSON.parse` | Guard rejects request before reaching `analyzeSegariDocumentsWithGemini` |
| 3 | Handler returns structured JSON with HTTP `413` or `400` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Oversized or malformed requests to the AI analysis route are rejected cleanly with structured JSON responses on both Express and Cloudflare Workers.

### Non-Object JSON Payload & Apps Script Batch Bounding
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Type Validation & Unbounded Loop Input |
| Impact | Medium |
| Affected File | `server.ts:488-490`, `src/edge/apiHandler.ts:197-223`, `apps-script/Code.gs:215-216` |
| Test Scenario | `POST /api/sheets-config` with `[]`, `POST /api/segari/analyze` with `null`, and `issueNumbers` with negative or excessive `kwitansiCount` |

#### How It Was Fixed
Added `isPlainObject` / `readJsonObject` type guards returning HTTP `400` for non-object JSON bodies on all API POST endpoints, and bounded `kwCount` / `ttCount` in `apps-script/Code.gs` to `0..200`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Caller sends `[]` or `null` to `/api/sheets-config`, `/api/sheets-proxy`, or `/api/segari/analyze` | Express and Edge handlers check `isPlainObject(body)` |
| 2 | Array/primitive fails plain-object validation | Endpoint returns HTTP `400` with `INVALID_JSON_PAYLOAD` before reading properties |
| 3 | Apps Script `issueNumbers` receives `kwitansiCount` / `ttCount` | `Math.max(0, Math.min(200, Math.floor(Number(...)) \|\| 0))` bounds loop iterations |

#### Conclusion
**Fix Verified** - Verified via automated `handleApiRequest` integration tests returning HTTP `400` for `[]` and `null` payloads across endpoints.
