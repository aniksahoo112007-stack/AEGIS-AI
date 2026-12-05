# Phase 04.1 Universal AI Gateway

The existing AIProvider interface remains the orchestration boundary. createAIProvider returns the explicit Mock implementation or a UniversalGateway. Academic agents contain no provider HTTP logic. The gateway registers approved adapters and up to two configured models per provider, chooses a model with the required structured-academic capability and normalizes responses into the unchanged strict AEGIS output contract.

| Provider | Transport | Capability and cost boundary |
| --- | --- | --- |
| Gemini | Native generateContent REST | Native JSON schema; existing primary/fallback configuration retained; free account/model confirmation required under free-only policy |
| Groq | OpenAI-compatible chat completions | Explicitly declared JSON schema or JSON-object capability; free account/model confirmation required |
| OpenRouter | OpenAI-compatible chat completions | Exact model allowlist; :free suffix under strict free-only mode; one approved upstream, no upstream fallback, zero-price caps and ZDR/data-collection restrictions |
| Cloudflare Workers AI | Account-scoped native inference | Model-specific JSON schema/JSON-object declaration; credentials and free-tier confirmation required |
| DeepSeek official | OpenAI-compatible chat completions | Disabled by default, never considered free; separate paid authorization gates |
| xAI official | OpenAI-compatible chat completions | Disabled by default, never considered free; separate paid authorization gates |
| Local / LM Studio | Loopback OpenAI-compatible endpoint | Explicit enablement/model/capability; no internet needed for local inference itself |
| Mock | Existing deterministic local implementation | Explicit development mode only; never a fallback for a failed real provider |

Configured models are registered, not discovered through unattended network calls. Administrator connectivity diagnostics make a distinct metadata request; successful model listing does not prove generation or account/model eligibility. Structured compatibility is verified only by a successful structured inference. Configured capabilities are declarations until tested. Unknown models are not automatically assigned a structured capability, except the preserved Gemini JSON-schema convention. Documentation examples do not prove the user's account can use a model.

The default routing order is Gemini, Groq, OpenRouter, Cloudflare, Local. Only configured, enabled, server-allowlisted, cost-eligible, privacy-eligible and capability-compatible providers participate. In auto mode independent providers' primary models precede same-provider fallback models. For a later agent stage in the same workflow, a previously validated successful provider is preferred, with all policies rechecked. This bounded process-local preference avoids wasting the last shared attempt on a primary that already failed. Explicit single-provider selection stays within that provider. There is no arbitrary URL, model, provider or tool selection in frontend academic requests.

Gemini and Cloudflare keep native request/response handling. Groq/OpenRouter/DeepSeek/xAI/local share one HTTP layer. Requests are non-streaming, reject redirects, use bounded responses and propagate cancellation. Output schemas use required nullable optional task fields for strict native schema modes; null optional fields are removed before the unchanged AEGIS schema is applied. Unknown fields, wrong types, bad evidence aliases and unsupported material findings are rejected. Constrained JSON mode still receives strict backend validation. Model-generated tools/code are never executed.

The gateway checks compact input size and recognizable credentials/emails, known protected names/emails and configured secrets before dispatch. Protected values, explicit account/institution/run identifiers and private Faculty notes never enter the generated payload. User free text is not a general-purpose anonymizer; do not include unnecessary personal information. Actual institutional data is blocked externally until an institution-approved server data policy exists. Synthetic classification also needs the server's explicit synthetic-institution allowlist.

The same asynchronous workflow deadline and reserved transport-attempt budget cover providers, alternate models and retries. Attempt callbacks recheck current academic authorization/source guards before dispatch or ledger publication. Successful failover creates only the existing final result/proposal transaction, not another workflow or another proposal. Unused attempt reservations are returned before a later agent stage. Deterministic attendance/marks tools do not require any provider.

Durable safe telemetry records agent/provider/model, start/end times, elapsed time, success/failure/skip, normalized category, fallback reason, remaining budgets and returned token usage. It excludes prompts, hidden reasoning and unnecessary model output. Dispatch metadata records an attempted transport; it is not proof that an upstream received or billed a request. Failed/unreported usage stays partial. No cost or uptime percentage is invented.

Provider health/circuits are process-local, shared by the gateway instance. Firestore workflow/diagnostic admission and operation IDs are durable and shared. Production needs coordinated circuit state and a shared HTTP gateway limiter across replicas; this implementation does not claim that those are deployed. No provider, paid service or public deployment was activated.

See PROVIDER_CONFIGURATION.md, PROVIDER_FAILOVER.md, LOCAL_AI_SETUP.md and the current implementation report for exact setup and actual acceptance results.
