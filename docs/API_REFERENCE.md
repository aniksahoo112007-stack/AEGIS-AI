# REST API v1

The normalized version path is `/api/v1` (the source request’s `apiv1` text omitted separators). All timestamps are ISO 8601 UTC strings. Every response includes a newly generated UUID `requestId`, also returned as `X-Request-Id`. Protected responses use `Cache-Control: no-store`.

```json
{"success":true,"data":{},"requestId":"UUID"}
```

```json
{"success":false,"error":{"code":"AUTH_REQUIRED","message":"Please sign in to continue."},"requestId":"UUID"}
```

| Method and path | Authentication | Behavior |
| --- | --- | --- |
| GET `/health` | None | Process liveness, phase, environment and AI mode; does not claim dependencies are reachable |
| GET `/ready` | None | Bounded Firestore read readiness; 503 when dependency fails |
| GET `/api/v1/auth/me` | Firebase bearer ID token | Creates a default Student profile if absent; returns profile, verified-email state and environment |
| GET `/api/v1/profile` | Firebase bearer ID token | Own profile only; no cross-user target parameter |
| PATCH `/api/v1/profile` | Firebase bearer ID token | Validates allowlist, updates own profile and writes audit metadata atomically |
| GET `/api/v1/dashboard` | Firebase bearer ID token | Own student snapshot or assigned/institution staff summary; academic data requires verified email |
| GET `/api/v1/admin/overview` | Administrator | Same scoped overview behind an explicit administrator gate |

`Authorization: Bearer <Firebase ID token>` is required for API routes. New users are Students with no institution. Mismatched access claims return 401 `CLAIMS_STALE`; the client may force-refresh once. Suspended profiles return 403. Firebase token expiry/revocation/disabled users return 401; temporary verification service failures return 503.

## Profile update

```json
{"displayName":"Alex Morgan","academicGoal":"Study Python for 30 minutes each weekday.","theme":"dark"}
```

`displayName` is required, trimmed, 2–80 characters. `academicGoal` is optional, trimmed, at most 240 characters. `theme` is optional `dark|light`; the UI theme toggle is stored locally, independently of this optional profile preference. Unknown fields cause 400, including role, institution, results, risk scores or timestamps. No generic profile-by-id endpoint exists.

## Dashboard DTO

Returns `mode`, `aiMode`, `role`, `institutionName|null`, `twin|null`, `classrooms[]`, `studentCount`, `enrollmentCount`, `countsLimited`, and `notifications[]`. The student twin separates verified numeric records from interpretation status/evidence. Staff endpoints return aggregate enrollment counts without individual student names or academic results. Notifications are currently empty; no delivery service is activated.

## Errors, limits and reliability

| Status | Typical codes |
| --- | --- |
| 400 | VALIDATION_ERROR, INVALID_JSON |
| 401 | AUTH_REQUIRED, AUTH_INVALID, CLAIMS_STALE |
| 403 | FORBIDDEN, ACCOUNT_SUSPENDED, EMAIL_UNVERIFIED, SCOPE_MISMATCH, ORIGIN_FORBIDDEN |
| 404 | NOT_FOUND, PROFILE_NOT_FOUND |
| 413 | BODY_TOO_LARGE |
| 429 | RATE_LIMITED (Retry-After supplied) |
| 500 | INTERNAL_ERROR (safe generic message) |
| 503 | AUTH_UNAVAILABLE, DEPENDENCY_UNAVAILABLE |
| 504 | REQUEST_TIMEOUT |

API limit defaults to 240 requests/minute per IP, with a separate profile write limit of 30 per configured window. In-memory stores are per process. CORS exposes Retry-After and X-Request-Id to the configured frontend origins; browser requests from other origins are denied. CORS is not authorization. JSON payloads are limited to 16 KiB. Successful writes must not be automatically retried after a timeout; a Firestore write may already have committed.

The future AI provider is not a public route. Future write APIs must add scoped authorization, idempotency keys, validation, approval gates, and an audit trail before exposure.
