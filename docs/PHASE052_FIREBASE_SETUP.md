# Phase05.2 operator-controlled Firebase and email preparation

No real project was created or contacted, credentials changed, account created, email sent, rule/index deployed or billing enabled in this implementation. Keep the existing local emulator database and backup. Source preparation is not live acceptance.

## Isolated environments

Use separate terminal/process environments for local emulator and approved cloud staging. Never copy emulator exports into a real project. Do not seed cloud data. An empty cloud database is expected: bootstrap an administrator, then use actual admin creation workflows. Existing local configuration stays untouched.

| Backend variable | Intended value |
| --- | --- |
| NODE_ENV | production for staging/production |
| FIREBASE_MODE | production |
| FIREBASE_PROJECT_ID | operator-approved real project ID, never demo-* |
| FIREBASE_CLOUD_APPROVED | true only after operator approves real resource access |
| FIREBASE_CREDENTIAL_PROJECT_ID | same explicitly verified project ID |
| FIREBASE_WEB_API_KEY | public Web API key belonging to that project; backend Auth REST credential operations need it |
| GOOGLE_APPLICATION_CREDENTIALS | absolute secure path to operator-managed ADC service-account credential OUTSIDE repository, or use managed workload identity ADC |
| CORS_ORIGINS | comma-separated exact approved HTTPS frontend origins, no wildcards/paths |
| ACCOUNT_PASSWORD_MIN_LENGTH | operator-declared minimum12-128, matching the Firebase project policy; all four character classes remain required |
| PORT | intended local/listening backend port; default5000 |
| APP_BASE_URL | exact approved HTTPS frontend origin, no query/path/trailing slash |
| AI_DATA_POLICY | retain synthetic_only; real student evidence is not approved for external inference |
| FIREBASE_AUTH_EMULATOR_HOST / FIRESTORE_EMULATOR_HOST | entirely absent in cloud processes |

Do not change provider keys/order/models/budgets. No paid AI permission or real-record external processing is granted. Deterministic records/math/history remain usable with external AI denied.

| Frontend public variable | Intended value |
| --- | --- |
| VITE_FIREBASE_MODE | production |
| VITE_FIREBASE_PROJECT_ID | same approved real project ID |
| VITE_FIREBASE_API_KEY | project's public client Web API key |
| VITE_FIREBASE_AUTH_DOMAIN | Firebase-configured auth domain for that project |
| VITE_FIREBASE_CLOUD_APPROVED | true only after explicit resource approval |
| VITE_API_BASE_URL | approved HTTPS backend origin |
| VITE_AUTH_EMULATOR_URL | absent in cloud builds |

Never put Admin credentials, service-account JSON, Brevo or AI keys into VITE_* variables. Public Firebase configuration does not replace Firestore rules or server authorization.

Existing emulator development uses FIREBASE_MODE=emulator, demo-* project, loopback Auth/Firestore hosts; frontend VITE_FIREBASE_MODE=emulator and loopback VITE_AUTH_EMULATOR_URL. Cloud approval flags default false. Existing production-build guard still rejects emulator web configuration; Vite manualChunks remains unchanged.

## Operator preparation checklist (not executed)

1. Select or separately approve creating the intended Firebase project. Do not enable billing automatically. Check available Firestore/free-tier constraints in that project.
2. Enable Email/Password Auth and Cloud Firestore only through separately approved operator actions. Configure a password policy matching or exceeding the app policy (at least12 characters, uppercase/lowercase/number/symbol; set ACCOUNT_PASSWORD_MIN_LENGTH to the actual configured minimum; the app exposes it through an authenticated policy endpoint and enforces it on backend/admin/setup mutations. Firebase policy enforcement remains authoritative for its own APIs).
3. Register the web application; copy only public client config. Add the exact frontend authorized domains. Review Firebase API-key restrictions so Auth REST and client operations work for the intended project.
4. Configure Firebase email action handler URL to the approved frontend /auth/action route and allow its continuation origin. Never send users to raw JSON endpoints.
5. Provision a dedicated backend identity with Firebase Authentication user-management permissions (Firebase Authentication Admin where required) and Cloud Datastore User for Firestore access. Do not use Owner/Editor or publish credential JSON. Use workload identity/ADC when supported. IAM is not per-student: repository authorization remains necessary.
6. Deploy existing firebase/firestore.rules and reviewed firebase/firestore.indexes.json ONLY after separate deployment approval. No deployment occurred here. New private ledgers are covered by default-deny client rules.
7. Configure separate backend/frontend environment values above; verify project identity/permissions without publishing credentials. Production refuses emulator/demo config, missing explicit cloud approval or mismatched declared credential project. Before listening in approved cloud mode, backend ADC must obtain an access token and pass read-only Firestore health/Auth lookup probes. No probe record/account is created; missing Auth probe UID is acceptable. This is not proof of every write permission. Those probes execute only when an operator starts the configured server; none ran in this task. Actual IAM/write-readiness still needs operator verification.
8. Confirm no synthetic profiles, enrollments, evidence or practice data were imported. Never delete populated cloud data as cleanup.

## First institution administrator

Use an explicitly authorized enabled identity with genuine verified email in the approved project. It can be created through approved Firebase/self-registration flows and actual verification. Do not falsify emailVerified. No public administrator registration is added.

From repository root in the isolated approved backend environment, after the operator reviews the command:

```powershell
npm run build -w @aegis/shared
npm exec -- tsx --env-file-if-exists=backend/.env scripts/bootstrap-institution.ts --uid AUTH_UID --institution INSTITUTION_ID --name "Institution Name" --project APPROVED_PROJECT_ID --operator TRUSTED_OPERATOR_ID --confirm BOOTSTRAP
```

Use the intended isolated environment file/process; do not overwrite the existing emulator .env to run this example. The script requires explicit project confirmation, rejects unrelated profile/institution ownership, atomically creates canonical institutions.ownerId/profile/audit, applies trusted claims and revokes sessions. A DB/claims interruption fails closed; rerun the same approved UID/institution to reconcile. It never creates demo academic records or accepts passwords as CLI arguments. It does not adopt a pre-existing institution with missing/conflicting ownership; review legacy ownership separately. Existing provision.ts remains the trusted explicit role-migration CLI, not ordinary admin web access.

## Email preparation

EMAIL_ENABLED=false by default. Actual Brevo sending requires approved cloud mode, EMAIL_LIVE_APPROVED=true, BREVO_API_KEY, BREVO_SENDER_EMAIL (a sender verified by the operator in Brevo), BREVO_SENDER_NAME, APP_BASE_URL and EMAIL_APPROVED_RECIPIENTS (explicit comma-separated exact recipient approvals). Credentials/sender/recipients are not invented. No actual sends are authorized by source implementation.

Configure the approved test recipient first; retain free-tier awareness. API acceptance is not delivery. Automatic resend loops and plaintext-password emails are forbidden. See PHASE052_IMPLEMENTATION.md for the implemented endpoint/status/recovery details and manual acceptance plan.
