# Security Specification — AR Ops & Collector Hub (Single-User Edition)

## 1. Data Invariants
1. **Single-User Ownership**: Every document in `/invoices/{invoiceId}`, `/master_chunks/{chunkId}`, and `/meta/{metaId}` belongs strictly to the authenticated AR Staff owner (`ownerUid == request.auth.uid`) or verified admin email (`aslamramadhan08@gmail.com` with `email_verified == true`).
2. **Atomic Invoice IDs**: `invoiceId` in `/invoices/{invoiceId}` must match `^[a-zA-Z0-9_\-]+$` with max length 64 and match `incoming().id`.
3. **Strict Schema & Bounds**: All string fields have explicit `.size()` bounds; no arbitrary unbounded fields are permitted (`hasOnly`).

## 2. The "Dirty Dozen" Payloads
1. **Unauthenticated Write**: `{ "id": "12600060477", "ownerUid": "anon" }` with `auth = null` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoof**: `{ "id": "12600060477", "ownerUid": "user1" }` with `email_verified = false` -> `PERMISSION_DENIED`.
3. **Cross-Owner Read/List**: Query `/invoices` where `resource.data.ownerUid != request.auth.uid` -> `PERMISSION_DENIED`.
4. **Owner Spoofing on Create**: `incoming().ownerUid != request.auth.uid` -> `PERMISSION_DENIED`.
5. **Shadow Field Injection on Create**: Adding `"isSuperAdmin": true` to `/invoices/12600060477` -> `PERMISSION_DENIED`.
6. **Shadow Field Injection on Update**: Adding `"hacked": 1` during status update -> `PERMISSION_DENIED`.
7. **Immutable Owner Mutation**: Changing `ownerUid` on update -> `PERMISSION_DENIED`.
8. **ID Poisoning**: Creating `/invoices/` with a 500-char ID or special characters -> `PERMISSION_DENIED`.
9. **Oversized String DoW**: Setting `catatan` > 500 chars or `namaPelanggan` > 200 chars -> `PERMISSION_DENIED`.
10. **Invalid Enum Value**: Setting `asalLokasi` to `"Mars"` instead of `"Sentul"` or `"GW"` -> `PERMISSION_DENIED`.
11. **Negative Nominal**: Setting `nominal` < 0 -> `PERMISSION_DENIED`.
12. **MasterChunk Oversize**: Setting `customersJson` > 900,000 chars -> `PERMISSION_DENIED`.
