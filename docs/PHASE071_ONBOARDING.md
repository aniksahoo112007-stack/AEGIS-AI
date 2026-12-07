# Phase07.1 — managed onboarding and transactional email

Source implementation: 7 December 2026. Branch premium-ui-integration. Baseline c4a58a5f478fbb730a39a63e3f21454c0b6774d2. Existing untracked frontend/vite.https.local.ts preserved. This is source preparation, NOT runtime acceptance.

## Confirmed causes and changes

Both AccountEmailRepository and Brevo transport required a static EMAIL_APPROVED_RECIPIENTS match. Newly provisioned users had no dynamic authorization path. Verification had only an explicit button. FirestoreUserRepository.ensure also created an unassigned profile for any valid unknown token; public registration and Google UI paths remained.

Repository eligibility now verifies current canonical UID/email/role/status, active institution, matching current Firebase UID/email/claims and completed provisioning provenance (profile/identity marker, ledger institution/UID/role/identifier/email/mode, consistent original operation/request). Broken provenance is denied even for a listed test address. Bootstrap owner-admin recovery is preserved. Explicit exact recipient entries remain a controlled legacy/testing channel for current matching institutional identities; no wildcard is implemented. Non-provisioned legacy accounts need trusted review rather than automatic approval.

Only trusted server records resolve the actual mail recipient. Strict routes accept no client recipient address. Database eligibility is rechecked transactionally at admission and immediately before dispatch. The repository passes an internal recipient authorization to the server-only transport; that authorization is not client input and is not serialized to Brevo. Global EMAIL_ENABLED, EMAIL_LIVE_APPROVED and FIREBASE_CLOUD_APPROVED gates remain enforced by the transport. Sender/key/origin checks remain. No key, sender, recipient, environment, certificate, proxy, Firestore rule/index or cloud record was edited.

Automatic verification is requested only from the existing post-password verification component. The API independently denies required-password, suspended/deleting/missing/foreign or invalid-provenance accounts. GET/auth/me, password change, revocation, fresh-session floor and genuine Firebase email verification are preserved. No email result activates academic access or rolls back password setup.

PATCH /api/v1/auth/email/automatic-verification accepts an empty strict body. A stable account/email operation key, existing transactional mail ledger and shared per-account limits deduplicate StrictMode, concurrent tabs, refresh and later logins. A prior explicit verification request covers the automatic attempt. Accepted/preparing/unknown/not_sent operations are not automatically resent; failed automatic delivery requires the existing explicit Request verification link action. No timers, polling, hidden retry or fake delivery status. Explicit requests retain60s minimum cooldown, at most2 per kind/account/hour and longer Retry-After protection. Acceptance remains unconfirmed delivery.

Public Google/signup controls and SDK creation/popup code were removed. /register redirects to /login. Email/password login and neutral password recovery remain. Backend rejects non-password providers before profile resolution, and unknown or institution-unassigned Firebase identities receive ACCOUNT_NOT_PROVISIONED without profile creation. Existing canonical administrator/password accounts remain supported; trusted Admin SDK bootstrap/provisioning is unchanged. No live account was inspected, changed or created by the executor.

## Operator configuration actions (not executed)

No per-recipient environment edit is needed for managed accounts. EMAIL_APPROVED_RECIPIENTS may now be empty in source validation; existing values need not be removed and remain exact testing approvals. Keep the global live-email approvals, verified sender, Brevo credential and trusted APP_BASE_URL. Load the new application code once through normal operator-controlled startup; new accounts then require no restarts. Do not modify credentials to test failures.

In Firebase Console, disable Google sign-in while keeping Email/Password enabled. Review existing linked identities; do not delete users or disable Email/Password as a signup workaround.

For Firebase Auth API-level prevention of public signup, review Identity Platform Settings > user actions, or the project client.permissions.disabledUserSignup setting. Google documents that end-user actions can be disabled while administrator-managed creation remains available. If this control is unavailable on the current project, obtain separate approval for a supported policy solution; no platform upgrade, billing change, blocking function or deployment was performed. Until that setting is applied, direct Firebase signup may still create Auth identities, but AEGIS denies them profiles and academic/API access.
Official references: https://docs.cloud.google.com/identity-platform/docs/concepts-manage-users and https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/Config .

## Verification status and commands

New/updated regression SOURCE covers managed Faculty/Student eligibility without static entries; strict recipients; current claims/provenance/status; concurrent/duplicate automatic requests; manual-first suppression; quota/cooldown/unknown outcomes; canonical verified recovery and neutral unknown responses; administrator recovery/password access; Google denial; no public signup controls; post-password verification UI and preserved resend; HTTP required-password gating and strict automatic request input; mocked Brevo serialization, emergency disable and429 behavior. Existing emulator integration source now requires pre-provisioned profiles and rejects unknown identities without writes.

All compiler/lint/tests/build/browser/emulator/cloud checks are UNEXECUTED under the standing telemetry/Keep blocked restriction. No rejected command, equivalent workaround or telemetry bypass was used. Hash/diff/archive inspection is preservation only. Operator-reported cloud/HTTPS/account/password functionality is historical evidence, not fresh executor verification.

After independent local review, operator commands from repository root:

```powershell
npm run build -w @aegis/shared
npm exec -w @aegis/backend -- vitest run --config vitest.config.ts tests/account-email.test.ts tests/managed-auth.test.ts tests/account-security.test.ts tests/account-provisioning.test.ts tests/production-preparation.test.ts
npm exec -w @aegis/frontend -- vitest run src/test/verification-onboarding.test.tsx src/test/auth.test.tsx src/test/account-security-ui.test.tsx src/test/auth-actions.test.tsx
npm run typecheck
npm run lint
npm test
npm run build
```

Do not run integrations against cloud records. The written Firestore integration changes require separately reviewed isolated emulator execution; no emulator was started/reset/reseeded here.

## Controlled manual acceptance

1. Review the diff and operator Console policy first. Use approved staging/test recipients and separately authorize any real sends; never damage real credentials or consume quotas for fault injection.
2. Admin creates Faculty and Student with new email addresses absent from EMAIL_APPROVED_RECIPIENTS. Preserve existing records and administrator session. Communicate temporary passwords separately.
3. Sign in temporarily: required-password gate must block academic/email actions. Change password; sign out/re-sign in after the existing session boundary. The verification screen should automatically request once, keep access restricted and report API acceptance separately from delivery.
4. Refresh, log in again and open a second tab; inspect the durable mail operations and Brevo requests to confirm one automatic dispatch, not one per page/tab. Backend authorization ignores injected recipient fields and denies wrong-institution/suspended/deleted/unfinished identities. Exercise these negatives in mocks or a reviewed isolated fixture, not by damaging real accounts.
5. Open the genuine Firebase verification link, then use I have verified my email. Academic entry must require genuine refreshed email_verified plus current role/institution/enrollment/assignment. Email acceptance alone never unlocks access.
6. Mock429/network/ambiguous delivery: no automatic resend; explicit resend must respect cooldown/hourly limits, preserve password setup and retain honest status. Verify known/unknown recovery responses are neutral.
7. Check Google/registration controls absent, /register redirects, direct unmanaged API tokens deny profile creation, existing administrator password login and managed account creation remain available. Confirm Firebase-level signup denial separately after the operator policy action.

Remaining blockers: strict compilation/tests, live email/verification acceptance, Firebase-level signup policy and any unsupported legacy provenance. Auth/UI/gateway runtime acceptance is not claimed. No commit/push/merge/deploy occurred. Source recovery: artifacts/phase071/01-before.zip and artifacts/phase071/02-after.zip, changed-files.json and final-integrity.json. These archives contain source only, no actual environments or HTTPS configuration.

## Changed files

- Authorization/email: backend/src/services/email-recipient.ts (new), backend/src/services/account-email.ts, backend/src/repositories/account-email.ts, backend/src/routes/account-email.ts, backend/src/config/env.ts (email validation only).
- Managed authentication: backend/src/middleware/auth.ts, backend/src/repositories/users.ts.
- Existing frontend boundaries: frontend/src/components/EmailVerification.tsx, frontend/src/pages/AuthPage.tsx, frontend/src/app/Router.tsx, frontend/src/pages/Landing.tsx (signup link removal only).
- Regression source: backend/tests/account-email.test.ts, backend/tests/managed-auth.test.ts (new), backend/tests/firestore.integration.test.ts, frontend/src/test/auth.test.tsx, frontend/src/test/verification-onboarding.test.tsx (new).
- Instructions/report: AGENTS.md, docs/PHASE071_ONBOARDING.md (new). No stylesheet or unrelated UI file changed.
