# Security Summary

### Issues Resolved
- **S1 — Exposed Production Apps Script URLs, Secret Keys, & Public Screenshots:** Removed all hardcoded deployment URLs (`DEFAULT_USER_WEBAPP_URL`, `DEFAULT_USER_DEV_URL`) and secret keys (`"aslam1478"`) from `src/services/sheetsBridge.ts` and `src/components/MasterSettingsModule.tsx`, and deleted the public screenshot assets under `public/assets/aistudio/`. Credentials now reside exclusively in server-side environment variables (`SHEETS_WEBAPP_URL`, `SHEETS_SECRET_KEY`, `AR_ADMIN_PASSCODE`).
- **S2 — Unauthenticated Automatic Data Fetch on Load:** Added server-side Admin passcode authentication (`/api/auth/status`, `/api/auth/claim`, `/api/auth/login`, `/api/auth/logout`) using `crypto.scryptSync` + `crypto.timingSafeEqual` in `server.ts` (and Web Crypto HMAC-SHA256 in `functions/api/[[route]].ts` for Cloudflare Pages). Session Bearer tokens are kept strictly in JavaScript runtime memory (never persisted to `localStorage` or `sessionStorage`), and the app starts in local Demo Mode until an administrator authenticates.
- **S3 — Apps Script Template Echoing Secret Key:** Extracted the production Google Apps Script to `/apps-script/Code.gs`, reading `SECRET_KEY` from `PropertiesService.getScriptProperties().getProperty('SECRET_KEY')`, rejecting empty keys, returning only `"Unauthorized"` on mismatch, and escaping formula-injection prefixes (`=`, `+`, `-`, `@`).
- **S4 — Open Proxy / Server-Side Request Forgery (SSRF):** Enforced strict URL host and path validation (`isAllowedAppsScriptUrl`) in both `server.ts` and `functions/api/[[route]].ts` so `/api/sheets-proxy` only connects to `https://script.google.com/macros/s/...` and follows redirects solely to `https://script.googleusercontent.com/macros/...`. All requests transmit the secret key in the POST body instead of URL query strings.
- **S5 & Supply-Chain Hardening:** Removed unused/vulnerable dependencies (`firebase`, `@firebase/eslint-plugin-security-rules`, `@google/genai`, `motion`, `esbuild`, `dotenv`, `eslint`), deleted unused Firebase configuration files, updated `package.json` metadata and `PORT` handling, and sanitized personal email PII in `src/demoData.ts`.
- **D1–D6 Data Integrity & Document Numbering:**
  - **D1:** `handleUpdateInvoicesAndWriteBack` merges partial updates by invoice `id` (`new Map(updatedList.map(i => [i.id, i]))`) so editing a single nominal or running `Update Hasil` on selected invoices never deletes unselected invoices.
  - **D2–D4:** Unified document numbering across Browser Print, `.prn` download, and PDF Bundle download (`issueAndLockNumbers()`), froze issued numbers in `lockedNumbersMap` prior to printing/downloading, restricted `"Pakai Nomor Lama"` in `Gabung` mode to groups that already share a single identical `noKwitansi`, and stopped writing `'TT-CETAK'` into `noKwitansi` when `activeMode === 'Tidak Wajib'`.
  - **D5:** Added atomic server-side counter increments via `LockService.getScriptLock()` (`action: 'issueNumbers'`).
  - **D6:** Grouped `writeBackToSheets` by each invoice's `sheetName` and cleared `invoices` when switching to an empty sheet tab.

### Safeguards Verified
- **Dependency Audit:** `bun audit` passes with **0 vulnerabilities** across 224 installed packages.
- **TypeScript Strict Compilation:** `tsc --noEmit` with `"strict": true` and `vite build` succeed with zero errors.
- **SSRF & Auth Gates:** Unauthenticated requests to `/api/sheets-proxy` and `/api/sheets-config` return HTTP `401`, and non-Apps-Script URLs are rejected with HTTP `400`.

## PoC Verification

1. **Secret & Hardcoded Key Elimination Check:**
   - Verified via `grep -rnE "aslam1478|AKfycb" src server.ts functions apps-script` that zero hardcoded keys or deployment IDs remain anywhere in the codebase.
2. **Unauthenticated Proxy Rejection & SSRF Allowlist Check:**
   - Calling `POST /api/sheets-proxy` without a valid `Authorization: Bearer <token>` header is immediately rejected with HTTP `401 Unauthorized`.
   - Submitting an internal/metadata URL (e.g., `http://169.254.169.254/latest/meta-data` or `https://example.com`) to `POST /api/sheets-config` is blocked by `isAllowedAppsScriptUrl` with HTTP `400`.
3. **Partial Update Preservation (D1) & Locked Print Numbering (D2/D3/D4):**
   - Updating a single invoice's nominal or running `Update Hasil` on 2 selected invoices preserves all 20 invoices in state via `byId` Map merge.
   - Issuing a new Kwitansi number freezes the assigned number in `lockedNumbersMap` so the printed/downloaded document and the saved `noKwitansi` match identically.
