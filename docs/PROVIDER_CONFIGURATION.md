# Provider configuration and manual credentials

Do not overwrite backend/.env. Its existing Gemini selection, model values, key and timeout configuration were preserved. Add/change settings manually after reviewing provider account billing, availability and privacy. Real credentials never belong in VITE variables, source, reports, screenshots, prompts or chat. Restart only the backend after configuration; do not restart/reseed the user's emulator services.

backend/.env.example contains blank templates for all settings. Default code/template mode remains explicit mock. Existing AI_PROVIDER=gemini is still understood, but Phase 04.1 also enforces approval, cost and data-handling policy. Configuration alone does not mean a provider is healthy or that an account can use the model.

| Setting | Default / meaning |
| --- | --- |
| AI_PROVIDER | mock; supports auto or an individual supported provider |
| AI_PROVIDER_ORDER | gemini,groq,openrouter,cloudflare,local |
| AI_PROVIDER_ALLOWLIST | Empty; exact approved server-side providers, comma separated |
| AI_FREE_ONLY | true |
| AI_ALLOW_PAID | false; disabling free-only alone does not authorize paid execution |
| AI_FREE_MODELS | Empty; exact provider:model references confirmed as free-tier eligible |
| AI_FREE_TIER_CONFIRMED | Empty; provider names whose account free-tier status the operator confirmed |
| AI_JSON_SCHEMA_MODELS | Exact provider:model references with native JSON-schema capability |
| AI_JSON_OBJECT_MODELS | Exact provider:model references using constrained JSON plus backend validation |
| AI_DATA_POLICY | synthetic_only; institutional_approved only after institutional approval |
| AI_SYNTHETIC_INSTITUTIONS | Empty; institution IDs explicitly designated for synthetic testing |
| AI_CIRCUIT_THRESHOLD | 2 appropriate consecutive failures |
| AI_CIRCUIT_COOLDOWN_MS | 30000; longer returned Retry-After is honored |
| AI_MIN_ATTEMPT_MS | 500 remaining milliseconds needed before dispatch |
| AI_COMPLETION_RESERVE_MS | 1500 milliseconds reserved for validation/commit/cleanup |
| AI_TIMEOUT_MS | 10000 maximum per transport; clamped to remaining deadline |
| AI_MAX_RETRIES | 1 bounded retry for explicit-provider mode |
| AI_WORKFLOW_TIMEOUT_MS | 30000; configurable 100..90000, without extending HTTP status connections |
| AI_WORKFLOW_MAX_CALLS | 3 actual attempted transports, configurable 1..4 |
| AI_WORKFLOW_MAX_TOOLS | 8, preserving the original bound |
| AI_WORKFLOW_MAX_OUTPUT_TOKENS | 3600 overall configured cap, at most 1200 per invocation |
| AI_WORKFLOW_CONCURRENCY | 4 database-wide active workflow/diagnostic leases |
| AI_WORKFLOW_REQUESTS_PER_MINUTE | 6 new workflow starts per user |

Existing two-active-workflows-per-user, general HTTP rate limits, HTTP deadlines, authentication and Firestore guards remain in place. Do not raise every timeout to troubleshoot an external provider. With a 30-second workflow, a 25-second first attempt leaves little time for failover; a shorter 8-10 second attempt budget is usually more coherent for a synthetic demonstration. Availability/latency must still be measured, not assumed.

Provider-specific settings:

```dotenv
GEMINI_API_KEY=
GEMINI_MODEL=
GEMINI_FALLBACK_MODEL=
GROQ_API_KEY=
GROQ_MODEL=
GROQ_FALLBACK_MODEL=
OPENROUTER_API_KEY=
OPENROUTER_MODEL=
OPENROUTER_FALLBACK_MODEL=
OPENROUTER_FREE_ONLY=true
OPENROUTER_MODEL_ALLOWLIST=
OPENROUTER_UPSTREAM_ALLOWLIST=
CLOUDFLARE_ACCOUNT_ID=
CLOUDFLARE_API_TOKEN=
CLOUDFLARE_AI_MODEL=
DEEPSEEK_ENABLED=false
DEEPSEEK_API_KEY=
DEEPSEEK_MODEL=
XAI_ENABLED=false
XAI_API_KEY=
XAI_MODEL=
LOCAL_AI_ENABLED=false
LOCAL_AI_BASE_URL=http://127.0.0.1:1234/v1
LOCAL_AI_MODEL=
LOCAL_AI_API_KEY=
```

Missing optional credentials do not prevent startup. The existing explicitly selected Gemini mode still requires its key and model. Other unavailable adapters are displayed as not configured and skipped without inference. Model IDs are operator-selected; none is silently installed, replaced or upgraded.

For a Gemini/Groq synthetic demonstration, manually set GROQ_API_KEY in backend/.env while retaining the existing Gemini key. Select models actually available to the account, then configure the following pattern. Replace placeholders, do not paste them literally or erase an existing key:

```dotenv
AI_PROVIDER=auto
AI_PROVIDER_ORDER=gemini,groq,openrouter,cloudflare,local
AI_PROVIDER_ALLOWLIST=gemini,groq
GEMINI_MODEL=<existing verified model>
GROQ_MODEL=<Groq model verified for your account>
AI_FREE_MODELS=gemini:<same Gemini model>,groq:<same Groq model>
AI_FREE_TIER_CONFIRMED=gemini,groq
AI_JSON_SCHEMA_MODELS=groq:<same Groq model>
AI_DATA_POLICY=synthetic_only
AI_SYNTHETIC_INSTITUTIONS=<synthetic demo institution ID>
```

Groq's official structured-output documentation lists openai/gpt-oss-20b as a native strict-schema example. This is a documentation example, not a hardcoded application default, an availability guarantee or proof of the account's billing tier. The user's configured Gemini IDs gemini-3.8-flash and gemini-3.5-flash-lite occur in current official documentation; their availability to this project is unverified. No configured model/key was overwritten.

Free-only does not mean arbitrary provider/model names are free. Gemini/Groq/Cloudflare require explicit account and exact-model confirmation. Their APIs do not supply a universal per-request zero-price guarantee; the operator must use an appropriate account with billing/upgrades disabled. Promotional credits do not count as an automatic free allowance. OpenRouter additionally requires an exact allowlisted :free model, pins one approved upstream, disallows upstream fallback and sends zero-price caps with ZDR/data-collection constraints. If no approved compatible free endpoint remains, the request fails. It never upgrades to a paid model. Official DeepSeek/xAI stay disabled and non-free; hosted DeepSeek-family models may be selected through another approved provider if that provider's policies permit them.

Administrator diagnostics: open /app/administrator/providers. Connectivity only is a metadata request; Minimal inference and Structured compatibility require separate explicit confirmations and use only synthetic input. Per-provider checks are limited to one per 30 seconds locally; durable admission permits two per administrator per minute and one active diagnostic per administrator, sharing the global execution slots. A repeated operation UUID replays its stored result instead of sending another request. No key editor or automatic background health polling exists.

Official consoles and references:

- Gemini keys: https://aistudio.google.com/apikey ; models/structured output: https://ai.google.dev/gemini-api/docs/models and https://ai.google.dev/gemini-api/docs/structured-output
- Groq keys: https://console.groq.com/keys ; models and capabilities: https://console.groq.com/docs/models and https://console.groq.com/docs/structured-outputs
- OpenRouter keys: https://openrouter.ai/settings/keys ; routing: https://openrouter.ai/docs/guides/routing/provider-selection
- Cloudflare tokens: https://dash.cloudflare.com/profile/api-tokens ; JSON mode: https://developers.cloudflare.com/workers-ai/features/json-mode/
- DeepSeek console: https://platform.deepseek.com ; JSON output: https://api-docs.deepseek.com/guides/json_mode/
- xAI console: https://console.x.ai ; documentation: https://docs.x.ai
- Local API: https://lmstudio.ai/docs/developer/openai-compat/structured-output

Quotas, models, capabilities, upstream availability and prices may change. Verify them again when configuring credentials. None of the unconfigured adapters is claimed to work live.
