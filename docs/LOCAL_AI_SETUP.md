# Optional LM Studio / local OpenAI-compatible inference

Local inference is optional and disabled by default. No model/server was installed, downloaded, started or claimed to be running by this implementation. The adapter uses only an explicitly configured loopback /v1 endpoint; frontend requests cannot supply arbitrary URLs. URL credentials, query parameters, non-loopback hosts and redirects are rejected.

If an appropriate model is already loaded in LM Studio, use its Developer server screen to obtain the exact loaded model ID and start its local API. Confirm structured-output support for that model through the model card and an explicit synthetic test. Do not assume every small model supports the required schema. On the user's RTX 4050 / 32 GB machine, an already available quantized model around 7B-8B is a reasonable starting point to evaluate, using modest context and GPU-memory settings; memory fit and schema accuracy still require measurement. Nothing is downloaded automatically.

Configure backend/.env manually, preserving other existing values:

```dotenv
AI_PROVIDER=local
AI_PROVIDER_ALLOWLIST=local
LOCAL_AI_ENABLED=true
LOCAL_AI_BASE_URL=http://127.0.0.1:1234/v1
LOCAL_AI_MODEL=<exact loaded model ID>
LOCAL_AI_API_KEY=
AI_JSON_SCHEMA_MODELS=local:<same exact loaded model ID>
AI_FREE_ONLY=true
AI_ALLOW_PAID=false
```

Set LOCAL_AI_API_KEY only if the server requires authentication; it is server-only. For auto failover add local to the approved allowlist and routing order while retaining other providers' separate cost/privacy approvals. If a model offers only constrained JSON, use AI_JSON_OBJECT_MODELS instead of declaring native schema support; all output is still strictly validated by AEGIS. An undeclared capability is skipped rather than guessed.

Restart the backend only. In /app/administrator/providers run Connectivity only, then separately confirm Minimal inference and Structured compatibility using synthetic input. An HTTP connection alone does not prove model generation. Local connection errors, schema failures and cancellation receive the same bounded handling as external adapters. If no eligible local server is available and external routes fail, AEGIS reports reasoning unavailable instead of fabricating analysis or silently switching to Mock.

Local generation itself does not require internet once a compatible model/server is loaded. The rest of AEGIS still needs its configured frontend, backend and Firebase services; this is not a claim that the entire application has been verified offline. Preserve running Firebase emulators and user data; do not restart/reseed them as a local-model troubleshooting step. Official academic records and deterministic attendance/marks tools remain independent of model availability.

Reference: https://lmstudio.ai/docs/developer/openai-compat/structured-output

Live local inference verification is NOT RUN. Ordinary tests use mocked transports only. Current final verification also remains blocked by automatic approval review and the user's decision to keep it blocked; see PROVIDER_FAILOVER.md.
