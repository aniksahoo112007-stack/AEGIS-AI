# Phase 01 implementation plan and risks

1. Inspect the workspace and runtime. Preserve existing work. The workspace was empty; Node 24.15.0, npm 11.12.1, Git 2.54.0, and a JDK 21 installation were found.
2. Establish npm workspaces, strict TypeScript, shared Zod contracts, source organization, configuration isolation and secrets exclusions.
3. Implement the Express request boundary, token verification contract, default Student profile, trusted role provisioning, institution/assignment-scoped repositories and atomic profile audit writes.
4. Add Gemini/mock provider contracts, timeout/retry/deduplication protections, future agent/tool types, deny-by-default Firestore rules/indexes and isolated emulator seed data.
5. Implement the visual identity, authentication pages, reusable responsive dashboard shell, three role views, profile editing and query reliability protections.
6. Write focused API/provider/frontend/rules tests, prepare Cloud Run/Hosting configuration and PowerShell setup instructions, then run quality gates and report actual verification.

## Risks discovered

- Terminal DNS cannot resolve registry.npmjs.org; installing missing Firebase, TanStack Query, Motion and testing/tooling packages is blocked. A complete lockfile and peer compatibility cannot be verified here.
- Terminal connections to loopback also return EACCES. Ordinary HTTP and emulator tests cannot be verified in this restricted environment.
- Oracle’s generic Java PATH shim hung. The installed JDK executable at the documented path works; no system software was installed.
- Existing cached tools enable strict shared-schema checking and in-process HTTP middleware/provider tests, but do not establish browser, Firebase or production build compatibility.
- Firestore Admin bypasses client rules; repositories must remain narrowly scoped. Multi-instance limits and AI execution idempotency require shared infrastructure before future live workflows.

The source implementation followed this scope. Phase 01 acceptance remains pending the blocked full quality gates. No paid resources, deployment or remote push was performed.
