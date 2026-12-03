# Security and privacy boundaries

## Identity and authorization

Firebase Authentication owns passwords and session persistence. The API verifies Firebase ID tokens using `verifyIdToken(token, true)` (including revocation/disabled checks) and never accepts uid/role/institution from an untrusted request body. On first access the user repository creates a Student profile with no institution. Elevated claims do not elevate a missing profile. Role and institution must match the active trusted profile on every request.

Client profile updates have a strict Zod allowlist. A single Firestore transaction updates the profile and records action/field names in `auditLogs`; it does not duplicate academic goals or email in logs. Profiles and audit rows cannot be edited by any Firebase client. The access CLI creates an audit record before setting custom claims, then revokes sessions. If either step fails, DB/claims mismatch fails closed; rerun the trusted CLI to repair it. IAM operators themselves are trusted and must be individually accountable.

All direct academic Firestore reads and every client write are denied, including administrator clients. The browser uses the REST gateway. Admin SDK bypasses rules: student reads are uid-bound, staff classroom queries include institution and assignment, and every returned twin checks institution/owner. Default rules also deny future collections. Widening these permissions requires tested explicit scope checks and rules changes.

## Environment isolation and secrets

Both emulator hosts must be loopback, the project must begin `demo-`, and `NODE_ENV=production` rejects emulator mode. Real Firebase mode rejects all emulator host settings and demo project IDs. The seed refuses real mode. Frontend ordinary builds reject emulator mode; an explicit `--mode demo` build is local only. Public Firebase web identifiers are configuration, not server secrets. Gemini API keys and service-account credentials must stay server-side.

Use Application Default Credentials in production through a dedicated Cloud Run service identity. Prefer short-lived IAM credentials to downloaded service-account keys. `.gitignore`/`.dockerignore` exclude environment files, common credential filenames, private keys, logs and build output. Secret scanning and human review remain required before any future remote push. No remote push, deployment or resource creation is authorized by the Phase 01 implementation request.

## HTTP and browser protections

Helmet, strict CORS, bounded JSON bodies, process/request deadlines, rate limits, no-store responses, safe error envelopes and random request IDs form the HTTP boundary. Logs contain method, request id, status, duration and known error codes only; no tokens, request bodies, prompts, emails or academic records are logged. React escapes profile text. Firebase Hosting configuration adds CSP, frame restrictions and content-type protection. Production CORS must use exact HTTPS origins.

The web SDK persists authentication in browser storage. Tokens are not manually copied into localStorage. Shared devices should sign out after use. No custom cookie session is used, so cookie-based CSRF does not authorize bearer API requests. Firebase popup/authorized-domain setup and production hosting headers require real-browser verification before release.

## Academic data and AI

Minimize data collected. Keep institution records, interpretations and synthetic fixtures clearly separated. Do not use incomplete records to label a student permanently. The twin stores evidence completeness and not-evaluated/insufficient-data states; the seed supplies no risk score. Forecasts must remain conditional with limitations made visible.

The AI interface accepts numeric allowlisted metrics plus evidence references, strips institution/subject identifiers before the transport, validates structured output and evidence references, and requires human approval for recommendations. It exposes no tools, code execution or database access. Prompt restrictions are defense in depth, not a guarantee. Future agents need authorization outside the model, a durable run ledger, constrained tools, prompt-injection testing and audited approvals. Never send contact details, academic goals, free-form student notes or unnecessary PII to the provider.

## Operational work before production

Replace per-process limits/deduplication with shared durable infrastructure before multi-instance agent execution. Define retention/deletion/appeal procedures with the institution, backup/restore policy, access review, incident response, budget limits, and monitored error alerts. Current client APIs intentionally provide no student-data deletion/export workflow. Review actual applicable privacy requirements with the institution before processing real records. These operational policies are not claimed complete by this source implementation.
