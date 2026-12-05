## Phase 04.1 supersedes the earlier mock-only status

The user subsequently configured Gemini manually and reported independent timeouts/provider errors. That existing backend/.env/key remains unchanged. No live inference was performed in Phase 04.1. Gemini is now one approved route in the universal gateway; see PROVIDER_CONFIGURATION.md for manual approval, free-tier/model and synthetic-institution settings. The earlier Phase 04 mock-only text below is historical, not the current environment state. Do not overwrite the user's existing key or infer invalid credentials from a timeout.

# Gemini and explicit mock mode

Current state: AI_PROVIDER=mock. Existing backend/.env was preserved. No real API key or model was configured and no live Gemini call was made during this execution. Local mock mode is a supported, clearly labeled demonstration path. Deterministic attendance/marks arithmetic does not invoke a model. Mock text never claims a genuine model ran, and mock practice feedback has a null score rather than fabricated semantic marks.

The existing provider implementation was extended, not replaced and no SDK/dependency was added. It uses Google's generateContent REST API with JSON MIME type and a response JSON schema, followed by local Zod and evidence-reference validation. The official GenerateContent, structured-output and model documentation was reviewed. Model availability for this user's account remains unverified. There is no fabricated default model identifier.

Only after the user explicitly configures credentials, edit the server-only backend/.env:

```dotenv
AI_PROVIDER=gemini
GEMINI_API_KEY=<your server-only key>
GEMINI_MODEL=<model actually available to your account>
GEMINI_FALLBACK_MODEL=
AI_TIMEOUT_MS=10000
AI_MAX_RETRIES=1
```

Never use VITE_* for a key, commit a key, paste a key in chat or place it in client code. Select any fallback explicitly from available models. Restart the backend after configuration. AI_WORKFLOWS_ENABLED=true is required explicitly in production; local development defaults enabled. The complete optional workflow budgets are listed in backend/.env.example. Keep mock mode for offline demonstrations and tests.

The transport sends compact metrics/aliases/timestamps and only task-relevant topic, difficulty, goal amounts, validated prior findings or submitted practice text. It omits server institution/Student/run identifiers, display names, subject names and raw academic record identifiers. User-entered topic/answer text is untrusted and can itself contain personal information; this is not an automatic free-text anonymizer. Provider outputs cannot execute tools or external actions. Avoid entering unnecessary personal information in practice responses.

Input size, schema, output tokens, attempts, deadlines, concurrency and duplicate requests are bounded. Only retryable failures permit bounded retry/fallback; Retry-After is honored when it fits the remaining provider budget. Quota, invalid output, timeout and cancellation are explicit failure states. A Gemini failure never silently changes to mock. Token totals are displayed only when the provider reports them; failures and retries may make usage partial. No billing/cost estimate is fabricated.

Live verification remains NOT RUN: no credentials configured. Tests use an injected transport or mocked fetch with synthetic credentials and make no real Gemini requests. Before institutional use, verify one successful configured response, actual model availability, quota handling and provider terms in the intended environment.

Official references:

- https://ai.google.dev/api/generate-content
- https://ai.google.dev/gemini-api/docs/structured-output
- https://ai.google.dev/gemini-api/docs/models
