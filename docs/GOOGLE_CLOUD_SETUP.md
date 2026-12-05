## Phase 04.1 manual provider setup - 4 December 2026

Existing Gemini .env/key/configuration are preserved; no live inference or authenticated listing was performed in this increment. DNS resolved; key-free HTTPS timed out from the executor, leaving the original Gemini failure unresolved. Model identifiers occur in official documentation but account eligibility is unverified. Use PROVIDER_CONFIGURATION.md for server-side keys, capability/free-tier/privacy approvals and optional adapters. No billing, promotional credits, paid provider, deployment or cloud resources were enabled.

## Phase 04 provider configuration - 4 December 2026

No public deployment, paid resource or cloud service was provisioned. Local AI_PROVIDER remains mock; GEMINI_API_KEY and explicit model must be configured by the user before live Gemini testing. See GEMINI_SETUP.md for server-only configuration and safe validation. Configuration and aggregate operational metadata never prove live provider availability. Existing production ADC/Firebase protections are preserved. Production workflow admission defaults off until explicitly enabled and requires shared gateway rate limiting plus operational acceptance.

# Local emulators and future Google Cloud setup

## Local development, no billing

Use Node 24 LTS and JDK 21. Java 21.0.10 was found at `C:\Program Files\Java\jdk-21.0.10`. The generic Oracle Java PATH shim hung during inspection; prepend the actual JDK bin path if needed. Do not silently install privileged system software.

```powershell
Set-Location -LiteralPath 'C:\Users\aniks\OneDrive\Desktop\AEGIS AI'
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-21.0.10'
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
java -version
node --version
npm --version
& .\scripts\setup.ps1
npm run emulators
```

In another terminal, run `npm run seed`, then `npm run dev`. Firebase CLI runs against a `demo-*` project; do not substitute a live project in the emulator configuration. Auth/Firestore/UI bind only on loopback. No CLI login is required for these local emulators. Seed data and demo passwords are intentionally public and synthetic. Registration uses the emulator normally; verification and reset links appear in the emulator terminal/UI rather than being emailed. Google popup behavior uses the emulator’s mocked provider flow and still requires interactive verification.

If `npm install` fails with `ENOTFOUND registry.npmjs.org`, resolve registry/DNS access in the execution environment and rerun setup. Do not disable TLS verification or use untrusted package mirrors. Commit the generated lockfile after all checks pass. Package versions and mutual compatibility are not considered verified until then.

## Environment reference

| Backend variable | Default/local value | Requirement |
| --- | --- | --- |
| NODE_ENV | development | production on Cloud Run |
| PORT | 5000 | Cloud Run provides PORT, typically 8080 |
| FIREBASE_MODE | emulator | production for real Firebase |
| FIREBASE_PROJECT_ID | demo-aegis-ai | Real approved project id in production |
| FIREBASE_AUTH_EMULATOR_HOST | 127.0.0.1:9099 | Required locally; must be absent in production |
| FIRESTORE_EMULATOR_HOST | 127.0.0.1:8080 | Required locally; must be absent in production |
| CORS_ORIGINS | localhost/127.0.0.1:5173 | Comma-separated exact HTTPS frontend origins in production |
| AI_PROVIDER | mock | gemini only when explicitly configured |
| GEMINI_API_KEY | empty | Backend secret; required only for Gemini |
| GEMINI_MODEL | empty | Explicit available primary model id; no invented/default model |
| GEMINI_FALLBACK_MODEL | empty | Optional available fallback; shares retry budget |
| AI_TIMEOUT_MS | 10000 | 50–30000 ms overall provider budget |
| AI_MAX_RETRIES | 1 | 0–2 retries total, including fallback |
| REQUEST_TIMEOUT_MS | 15000 | 50–60000 ms response deadline |
| RATE_LIMIT_MAX | 240 | API requests per window/IP |
| RATE_LIMIT_WINDOW_MS | 60000 | 1000–3600000 ms |
| TRUST_PROXY_HOPS | 0 | Use 1 only behind a trusted single-hop proxy; validate actual ingress |
| GOOGLE_APPLICATION_CREDENTIALS | not used locally | Optional ADC file path for trusted production CLI; prefer short-lived ADC |

| Frontend variable | Local value | Production |
| --- | --- | --- |
| VITE_FIREBASE_MODE | emulator | production |
| VITE_FIREBASE_PROJECT_ID | demo-aegis-ai | Approved Firebase project id |
| VITE_FIREBASE_API_KEY | demo-aegis-public-config | Firebase web app public API key, never a Gemini key |
| VITE_FIREBASE_AUTH_DOMAIN | demo-aegis-ai.firebaseapp.com | Web app authDomain |
| VITE_API_BASE_URL | http://127.0.0.1:5000 | Full HTTPS Cloud Run service origin |
| VITE_AUTH_EMULATOR_URL | http://127.0.0.1:9099 | Omit |
| VITE_FIRESTORE_EMULATOR_HOST/PORT | 127.0.0.1 / 8080 | Reserved for future direct SDK tooling; current browser uses no Firestore SDK |

Use `frontend/.env.development` locally. Never copy emulator settings into a generic frontend `.env` used by production builds. Vite config rejects explicit emulator settings in a normal build. A production bundle without Firebase configuration shows a setup error. The explicit `build:demo` command is for local preview only and must never be deployed.

## Production setup — requires separate explicit approval

The following is preparation guidance. Do not execute resource provisioning or deployment until the user authorizes it; billing can apply to Cloud Run, builds, databases, and AI usage.

1. In an approved Google Cloud/Firebase project, create a Firebase web app and copy its **public web configuration** into `frontend/.env.production`.
2. Enable Email/Password and Google providers in Firebase Authentication. Configure a support email, authorized frontend domains and verification/reset templates. Enable email enumeration protection and an appropriate password policy.
3. Create a Firestore database in the institution-approved region. Apply `firebase/firestore.rules` and `firebase/firestore.indexes.json` only after emulator/rules tests pass and deployment is approved. All academic access goes through the API.
4. Use a dedicated Cloud Run service identity with minimal Firestore read/write and Firebase Auth verification permissions. Add Auth user read permission needed by revocation checks. The offline provisioning operator needs a separate role with user-claim administration rights; do not give the runtime unnecessary role-provisioning authority.
5. Run with `NODE_ENV=production`, `FIREBASE_MODE=production`, the real project id, exact CORS origins, and **no** emulator host variables. Use ADC/attached identity rather than embedding service-account JSON.
6. After generating and reviewing `package-lock.json`, build the backend container from the root using `backend/Dockerfile`. Set Cloud Run request timeout above the application deadline, configure instance/concurrency limits, budgets and monitoring. The prepared container has a non-root runtime user; production container build has not been tested here.
7. Build the frontend with `npm run build -w @aegis/frontend` and deploy its `frontend/dist` through the prepared Firebase Hosting configuration only after approval. Review the CSP and narrow `connect-src` to the actual API origin. Check SPA deep links, Firebase popup flow, caching and headers.

No deployment commands are included in automatic scripts. `.firebaserc` defaults to the emulator demo project, which guards against casual accidental deployment; an approved real project must be chosen explicitly.

## First administrator and trusted membership provisioning

There is no public promote-user route. First register a normal Student through the application and verify email. Obtain its uid from Firebase Authentication. Create the institution document through an IAM-authorized data administration process (`id`, name, status `active`, createdAt/updatedAt UTC strings, synthetic false). For initial local demonstration, the seed does this automatically.

Run the provisioning command from a trusted operator workstation using ADC with the correct Auth/Firestore privileges. Point `backend/.env` to the intended environment, using no emulator hosts for real mode. Review all arguments carefully; the operator label is an audit label, while IAM credentials authorize the command.

```powershell
# Local emulator example, after seed; substitutes a real uid and institution in approved production:
npm run provision -- --uid demo-admin --role administrator --institution demo-institution --operator local-demo-operator
# Faculty example:
npm run provision -- --uid demo-faculty --role faculty --institution demo-institution --operator local-demo-operator
# Student membership uses the same trusted process with --role student.
```

The script requires an active verified Firebase account and active institution, updates the authoritative profile in a transaction with an audit event, sets custom access claims, and revokes refresh tokens. The user signs in again. If claims update fails after the transaction, requests fail closed; correct IAM/configuration and rerun. Faculty classroom assignments are separately trusted data, not granted merely by the Faculty role. Moving an existing student across institutions requires a separate reviewed migration of enrollments and academic records; this CLI does not migrate records.

## Gemini configuration

Create an API key in Google AI Studio for the approved account/project if real AI testing is authorized. Read the current model availability for that key using the official model list; select primary/fallback ids with structured-output support. Put the key and model only in backend configuration and set `AI_PROVIDER=gemini`. Phase 01 does not expose a user-facing AI generation endpoint, so navigation will not run the provider. Quota failures produce explicit errors, not mock substitutions. A paid key is not required for mock development, and no live Gemini call was made in this implementation session.

Official references consulted: [Firebase ID token verification](https://firebase.google.com/docs/auth/admin/verify-id-tokens), [custom claims](https://firebase.google.com/docs/auth/admin/custom-claims), [emulator configuration](https://firebase.google.com/docs/emulator-suite/install_and_configure), [Firestore emulator](https://firebase.google.com/docs/emulator-suite/connect_firestore), [Auth emulator](https://firebase.google.com/docs/emulator-suite/connect_auth), [Gemini generateContent REST](https://ai.google.dev/api/generate-content), [structured output](https://ai.google.dev/gemini-api/docs/structured-output), [Vite requirements](https://vite.dev/guide/), [TanStack retries](https://tanstack.com/query/latest/docs/framework/react/guides/query-retries).

## Phase 03 local verification

Continue using the existing Firebase emulators and existing installed dependencies. Do not run the original seed to recover this increment. New Phase 03 fixtures have a separate create-missing script. The source engine is deterministic and requires no Gemini call or paid Google Cloud service.

The installed google-gax universe check can attempt metadata/ADC discovery even for an emulator channel. Emulator initialization now explicitly configures `universeDomain: googleapis.com`; production credential initialization remains unchanged. This removes that unnecessary credential-discovery path, rather than granting metadata access.

When emulators already run, use the PowerShell environment variables and `npm run test:integration:running` shown in IMPLEMENTATION_REPORT.md. The ordinary `test:integration` launcher would attempt to start another emulator instance, so it was not run on occupied ports. Source indexes are additive and have not been deployed to production. No public deployment, paid service provisioning or Phase 04 work occurred.
