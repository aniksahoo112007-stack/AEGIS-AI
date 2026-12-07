# Phase07.2 - Institutional data governance and cloud demonstration authorization

Source preparation completed 7 December2026 on premium-ui-integration. Acceptance is PENDING executable and operator-controlled runtime verification. The operator reports Phase07.1 TypeScript, lint, production build and553 automated tests across separate runs passed; these are prior operator observations, not checks rerun here.

## Recovery and confirmed causes

Recovered current uncommitted Phase07.1 and Phase07.2 source at commit c4a58a5f478fbb730a39a63e3f21454c0b6774d2. Nothing was reset, stashed, discarded, restored or staged. Phase07.2 baseline hashes distinguish prior Phase07.1 changes. No matching Node/Python/Git process remained during recovery inspection. Before interruption, governance service/contracts, creation-path classification, workflow authorization, settings controls, operator scripts and backend tests were saved. The interrupted frontend test/documentation command never started. After reconnection, those missing tests, fixture repairs, recovery/privacy review and this report were completed.

Creation paths previously assigned synthetic solely from FIREBASE_MODE === emulator. Workflow readiness/generation relied on actor.profile.synthetic plus AI_SYNTHETIC_INSTITUTIONS, while institutional_approved globally permitted real data without a specific institutional approval. This confused deployment location with data class and did not establish uniform source classification.

## Authorization and classification

- New cloud institutions are protected by default. Neither global institutional_approved nor an institution allowlist alone grants processing permission.
- institutionDataGovernance/{institutionId} holds a strict, server-only policy: immutable classification, explicit external permission, revision, approved operator, operator approval reference and (for real data) institutional approval reference. References are opaque document references, not academic content or cryptographic proof of approval; the trusted operator must verify and retain the actual approval documents.
- Synthetic cloud designation can only be created alongside an absent, isolated institution and unused application owner profile. The creation procedure rejects existing records under that institution identifier, including orphaned academic evidence. It never adopts or reclassifies the current institution.
- Synthetic eligibility requires matching institution designation, operator approval, AI_GOVERNANCE_OPERATORS membership and exact AI_SYNTHETIC_INSTITUTIONS membership. The global policy continues to govern the gateway unchanged.
- Real-data eligibility additionally requires AI_DATA_POLICY=institutional_approved, exact AI_INSTITUTIONAL_APPROVED_INSTITUTIONS membership and documented institutional approval in the policy. A browser administrator cannot supply grants, approval references, identity or institution overrides.
- Existing record classifications are retained on edits, including attendance corrections. Newly created profiles, enrollments, academic configuration, attendance, assessments, marks, goals, support notes and workflow/practice records use institutional classification. Unknown legacy classifications are never promoted to synthetic.
- Existing emulator synthetic behavior remains supported within the isolated emulator environment; external synthetic routing still requires its existing explicit institution allowlist.

## Execution and user controls

GET /api/v1/admin/institution now includes governance status/blockers. PATCH /api/v1/admin/institution/data-governance accepts only operationId, expectedRevision and requestedMode. Administrators can request review or apply a protective block, never grant processing or change classification. Requests/blocks are institution-scoped, revision-fenced, idempotent and audited. Operator grants are available only through the trusted CLI/IAM boundary, with revision checks and retained policy history.

Every external model request validates current institution/operator/global authorization, actor/student classification and active status, classroom/subject/enrollment scope, attendance, assessments/results, selected goals and mastery sources. Missing/mixed/foreign/unverifiable sources are rejected before model reservation/dispatch. Each actual external provider attempt repeats authorization, including fallback/correction and practice draft/private-key/immutable-submission ownership and classification. Policy changes stop the next attempt. Requests already dispatched before revocation cannot be recalled. Mock and deterministic tools remain honestly labelled and do not substitute for failed external inference.

Existing strict generation contracts, protected-value filtering, payload minimization, provider order/models/transports, cost policy, circuits, retries, deadlines and token/attempt budgets remain unchanged. Policy/approval references are never added to provider payloads. New workflow/practice provenance is metadata, never sufficient authorization by itself. Legacy unclassified private practice records remain readable through existing authorized history/results, but external reevaluation fails closed pending separately approved reconciliation; no automatic backfill occurs.

Institution Settings reuses existing markup/styles for status, review/block and refresh. Copilot changes are limited to policy-aware notice logic and readiness freshness. Explicit governance refresh invalidates settings/readiness, not saved runs, practice results or predictive baselines. Navigation/window focus/manual refresh refreshes readiness without polling. Other tabs/processes can temporarily display stale hints; execution always rechecks server state. No automatic cross-tab push service was added.

## Configuration and safe isolated cloud procedure (OPERATOR ONLY; not executed)

Complete source checks first. These commands subsequently create NEW live metadata/claims only when a trusted operator explicitly approves running them. They are not instructions to modify the current institution or import demo data. Keep existing credentials, provider settings, local HTTPS/proxy and deployed rules/indexes unchanged.

1. Choose a NEW unused institution identifier, for example aegis-fictional-demo-20261207, and a separate test owner UID. Do not use the current institution or its administrator UID. Record operator approval for fictional data only.
2. Prepare an unused, enabled Firebase Email/Password test identity with an inbox controlled by the operator and genuine verified email ownership. No existing AEGIS profile may belong to that UID. Verification must use an approved genuine Firebase email-verification flow, not setting emailVerified manually. If no such identity exists, arrange this prerequisite separately; the new script neither creates Auth identities nor sends emails.
3. Through normal operator configuration management, append the NEW institution ID to AI_SYNTHETIC_INSTITUTIONS and the approved operator identifier to AI_GOVERNANCE_OPERATORS. Retain other approved entries. Keep AI_DATA_POLICY=synthetic_only, existing Groq/Cloudflare models/order, free-only policy, budgets and email approvals. These are exact lists, not wildcards. No actual environment file was edited here.
4. Build shared contracts and, from repository root with existing approved IAM credentials/configuration, run the explicitly confirmed creation command after replacing NEW_VERIFIED_TEST_UID:

```powershell
npm run build -w @aegis/shared
node --env-file=backend/.env.cloud --import tsx scripts/create-synthetic-institution.ts --project aegis-ai-24bd4 --institution aegis-fictional-demo-20261207 --uid NEW_VERIFIED_TEST_UID --name "AEGIS Fictional Demonstration" --operator demo-governance-operator --approval DEMO-REVIEW-20261207 --confirm CREATE_ISOLATED_FICTIONAL_INSTITUTION
```

The operator argument must exactly match AI_GOVERNANCE_OPERATORS. The script validates the project, genuine owner identity and empty isolated scope, atomically creates institution/profile/policy/audit, then sets owner claims and revokes sessions. Auth and Firestore cannot commit atomically: if the claims/revocation step is interrupted, rerun the EXACT same command and input. Only the exact trusted creation marker can resume; incompatible existing accounts or changed email/ownership require reconciliation. No passwords, academic evidence or emails are generated by this command.

5. Load the new code/configuration through the operator's existing trusted HTTPS/API startup procedure and sign in freshly as the isolated owner. In the existing administrator interface, create fictional departments/classrooms/subjects and managed Faculty/Student accounts. Use owned test inboxes and existing secure temporary-password delivery, personal-password change and genuine verification. Do not copy any real institutional evidence. New managed users need no recipient allowlist edits.
6. Assign the fictional faculty to exact classroom-subject offerings and enroll the fictional student. Record fictional attendance and a published assessment/result through existing authorized portals. Inspect the NEW records: institution/profile/academic source synthetic flags must be true and institution IDs must all match the isolated scope. Existing real institution records must remain unchanged.
7. In the isolated administrator System/Institution Settings, confirm synthetic designation and no operator/global blockers. In a fresh verified Student session, open Copilot, explicitly refresh configuration/evidence, then request Evidence Review. Readiness alone is not full evidence acceptance. Confirm real run completion, provider attempts, validation and result persistence; never infer success from a diagnostic alone. Practice generation/submission/evaluation may then be tested with fictional material.
8. Refresh/reconnect and confirm saved results persist. Apply a protective block in Settings and confirm new AI runs are denied while records, deterministic calculations and saved results remain available. Use mocks for mixed/foreign sources, faults and mid-fallback revocation; do not corrupt live data or force provider outages.

For separately approved real institutional processing: obtain the actual institutional authorization and operator approval; configure the exact institution ID in AI_INSTITUTIONAL_APPROVED_INSTITUTIONS and intentionally approve the global institutional_approved upper bound. Then the trusted operator may run:

```powershell
node --env-file=backend/.env.cloud --import tsx scripts/institution-data-policy.ts --project aegis-ai-24bd4 --institution APPROVED_INSTITUTION_ID --operator APPROVED_OPERATOR --approval OPERATOR_APPROVAL_REFERENCE --institutional-approval INSTITUTION_APPROVAL_REFERENCE --revision CURRENT_POLICY_REVISION --mode approved --confirm APPLY_REVIEWED_INSTITUTION_POLICY
```

Read the current revision from the authorized settings response/governance record; do not guess it. This does not turn real records synthetic. Use mode protected for an operator block. Re-enabling a synthetic demo after a protective block uses the same policy script with the demo institution, current revision and operator approval (no real-data institutional approval is required for fictional data). Do not use real-data approval merely to bypass a demonstration setup blocker.

## Verification

All Phase07.2 compiler/lint/tests/build/browser/emulator/cloud checks remain UNEXECUTED. The standing automatic-review rejection involving unapproved Visual Studio telemetry, and the operator's Keep blocked decision, remain binding. No rejected commands, indirect equivalents or telemetry disabling were attempted. Source/diff/hash/archive checks are preservation evidence only.

Written regressions cover protected default cloud mode, approved synthetic/real scopes, missing approvals and global restrictions, mixed/foreign evidence, HTTP role/strict-input enforcement, isolated creation/replay/orphan rejection, newly provisioned Faculty/Student flags and unchanged password requirements, academic record classification, emulator compatibility, zero-dispatch rejection, private-data payload minimization, classified practice generation/evaluation and legacy-private-key denial, voluntary proposal classification across approval, Groq-first validated Cloudflare fallback, revocation before fallback, settings controls and targeted readiness-cache invalidation. Existing provider/onboarding tests remain intact.

Operator-reviewed local commands, from repository root:

```powershell
npm run typecheck
npm run lint
npm exec -w @aegis/backend -- vitest run --config vitest.config.ts tests/data-governance.test.ts tests/institution-settings.test.ts tests/account-provisioning.test.ts tests/account-email.test.ts tests/managed-auth.test.ts tests/workflows.test.ts tests/gateway.test.ts tests/groq-validation.test.ts tests/cloudflare.test.ts tests/cloudflare-reliability.test.ts
npm run test:regression -w @aegis/backend
npm exec -w @aegis/frontend -- vitest run src/test/data-governance.test.tsx src/test/academic-cache.test.tsx src/test/verification-onboarding.test.tsx src/test/account-security-ui.test.tsx src/test/agents.test.tsx src/test/providers.test.tsx
npm test
npm run build
```

No cloud-backed integration run is authorized by these commands. Integration/security-rule checks require separately reviewed isolated emulator execution; never seed/reset the current project. New collections use direct-document access and existing client default-deny rules; no rule/index deployment was introduced. IAM/admin access, operator approvals/configuration, a genuinely verified unused test owner, real routing, sender behavior, rendering and cloud latency remain operator acceptance requirements. Revalidation adds bounded Firestore reads per attempt and rejects oversized evidence windows; latency/cost has not been benchmarked and existing time budgets were not increased.

## Recovery and preservation

artifacts/phase072/01-before.zip + baseline.json preserve the exact pre-Phase07.2 source (including valid uncommitted Phase07.1 work). 02-recovered-current.zip preserves the recovered interrupted state. Later source checkpoints, changed-files.json, full-working-tree.diff and final-integrity.json record completion and preservation. None contains actual environment files, credentials or HTTPS configuration. No older source was restored; no live reads/mutations, emails, AI requests, services, dependencies, commit/push/merge/deploy were performed.

## Exact Phase07.2 file inventory

- AGENTS.md
- backend/src/config/env.ts
- backend/src/repositories/account-provisioning.ts
- backend/src/repositories/command-center.ts
- backend/src/repositories/workflows.ts
- backend/src/routes/command-center.ts
- backend/src/services/institution-governance.ts (new)
- backend/tests/data-governance.test.ts (new)
- docs/PHASE072_DATA_GOVERNANCE.md (new)
- frontend/src/components/InstitutionSettings.tsx
- frontend/src/lib/academic-cache.ts
- frontend/src/pages/AgentCopilot.tsx
- frontend/src/test/academic-cache.test.tsx
- frontend/src/test/data-governance.test.tsx (new)
- scripts/bootstrap-institution.ts
- scripts/create-synthetic-institution.ts (new)
- scripts/institution-data-policy.ts (new)
- scripts/provision.ts
- shared/src/academic.ts
- shared/src/data-governance.ts (new)
- shared/src/index.ts
- shared/src/workflows.ts
