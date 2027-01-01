# Agent Backend Parity — Acceptance Checklist

Generated from the capability declaration table (`src/server/services/agent-backends.ts`) on 2026-07-23, branch `feat/pluggable-agent-backend`. Each capability carries an evidence level so the table cannot self-certify: **verified** = an executable conformance path has exercised it; **declared** = built but not yet exercised end-to-end.

## Capability matrix (opencode backend)

| Capability | State | Evidence | Conformance path |
|---|---|---|---|
| streaming | full | verified | Adapter E2E (`scripts/verify-opencode-adapter.ts`): text/thinking events streamed to result |
| toolRendering | full | verified | Adapter E2E: tool_use/tool_result events; `opencode-event-mapper.test.ts` |
| approvals | full | verified | Adapter E2E: permission.asked → core pending_approval → reply → file written; surface probes (`scripts/verify-opencode-surface.ts`) |
| askUserQuestion | full | verified | Surface probes: question.asked → /question/{id}/reply → session continues (+85 events); last credentialed proof used 1.18.4 |
| todos | full | verified | `opencode-event-mapper.test.ts`: todo.updated → task_started/task_updated |
| sessionManagement | full | verified | backend_session_id persisted + reattach (Adapter E2E); fork/children covered by driver ops |
| modelSwitching | full | verified | Provider→opencode mapping exercised in every E2E run (Kimi endpoint); `setModel` on the query handle |
| browser | full | verified | `browser-mcp-http.test.ts`: auth, initialize, tools/list; GUI/bot injection assertions (`__tests__/browser-mcp.test.ts`) |
| slashCommands | full | verified | Driver command endpoint routing + `getSessionBackendCommands`; discovery route is backend-aware |
| imageInput | full on declared image-capable models | automated verified; live provider walkthrough remaining | Client normalization/admission suites; Claude native image-block tests; OpenCode `file` part and transcript fixture round trips; shared history renderer tests |
| subagents | full | verified | `opencode-transcript.test.ts`: history translation + task/child pairing |
| analytics | full | verified | OpenCode REST history supplies per-message tokens, cost, model, tools, timestamps, and duration to the shared persistent cache |
| hooks | unavailable (both backends) | verified | Ground truth: hook scripts have no consumer on either backend; execution is its own work item |

## Multi-protocol Provider acceptance

| Flow / example | Status | Automated proof |
|---|---|---|
| F3 / AE3 one credential, per-Agent endpoints/models | verified | Provider migration/resolver/API/client suites |
| F4 / AE8 legacy upgrade | verified | storage migration reopen/idempotency and stable reference tests |
| F5 / AE5 incompatible selection | verified | resolver, session API, and accessible Provider selector tests assert no upstream request |
| AE4 OpenCode protocol isolation | verified | resolver and OpenCode adapter/runtime rebuild tests |
| AE7 preset ownership | verified | preset API and editable dirty-draft confirmation tests |

Provider deletion uses a count preflight and preserves dangling historical identity until explicit reassignment. Storage and API tests cover migration recovery.

## Acceptance Examples status

| AE | Status | Proof |
|---|---|---|
| AE1 claude-free install | **artifact proof in-session; device walkthrough remaining** | `COMATE_BUNDLE_BACKENDS=opencode npx tsx scripts/build-sidecar.ts` (exit 0) — resources contain the opencode executable and NO claude binary; build assertion (isFile) fails if any claude binary slips in. Full install-and-run walkthrough on a target device is the remaining manual step. |
| AE2 legacy claude session read-only | logic verified; UI walkthrough remaining | `agent-backends` availability rules + U5 read-only banner/send gate implemented and unit-tested; artifact walkthrough on the claude-free build is manual. |
| AE3 draft select → lock | verified | U5 selector (draft pre-select, locked badge) + U2 persistence/lock at first runtime + guard tests (409 on change) |
| AE4 approval flow on opencode | verified | Adapter E2E: approval UI payload → approve once → tool executes → file written; "always" maps to opencode's persisted rules |
| AE5 question stepper on opencode | verified | Surface probes on the pinned binary: question.asked → reply → session continues; bridge mapping unit-tested |

## Prompt image input boundaries

- Supported input is PNG, JPEG, WebP, and GIF, with at most 10 images and 20 MiB of normalized base64 data per turn. Static images are proportionally constrained to 2000×2000 and targeted below 4.5 MiB of base64 data per image; GIF is passed through unchanged and must already fit. Raw inputs above 20 MiB or 40 megapixels are rejected before normalization.
- Image intake is enabled only for a declared image-capable backend/model profile. Unknown, custom, and known text-only models remain disabled with an explanation; there is no silent text or file-reference fallback.
- Comate owns image bytes only while a draft is unsent or awaiting admission. After admission, Claude Code or OpenCode owns the transcript copy used for reload and resume. Missing or compacted historical media renders as unavailable rather than being recovered from a private Comate archive.
- Automated tests verify composition, normalization, atomic rejection and restoration, Claude/OpenCode provider translation, transcript normalization, optimistic reconciliation, and history rendering. A credentialed live-provider send/reload walkthrough remains an explicit release check and is not self-certified by these fixtures.

### Prompt image acceptance status

| Scenario | Status | Automated proof |
|---|---|---|
| Paste, drop, chooser, reorder, remove, preview, and image-only composition | verified | `PromptInput.browser.test.tsx`; `PromptImageRail.test.tsx`; `image-input.test.ts` |
| Oversized static normalization and atomic invalid/oversized rejection | verified | client `image-input.test.ts`; server `image-input-validation.test.ts` |
| Claude Code receives ordered native image blocks | verified with SDK boundary fixtures | `chat-service.test.ts`; `session-runtime.test.ts`; `server.test.ts` |
| OpenCode receives ordered file parts and replays transcript images | verified with pinned 1.18.23 adapter fixtures | `opencode-adapter.test.ts`; `opencode-transcript.test.ts` |
| Failed admission restores the full draft; accepted turns release draft bytes | verified | `chat-store.test.ts`; WebSocket admission tests |
| Reloaded history is backend-owned and optimistic replay is idempotent | verified with transcript fixtures | normalizer, chat-store, adapter, and renderer suites |
| Unsupported or unknown model disables image intake with a reason | verified | image profile, backend-store, and PromptInput suites |

## Distribution flavors

| Flavor | Command | Contents |
|---|---|---|
| default (dual backend) | `npm run release` | claude + opencode binaries |
| claude-free (enterprise) | `COMATE_BUNDLE_BACKENDS=opencode npm run release` | opencode only; build assertion fails if any claude binary slips in |

## Known declarations to revisit

- WeCom bot on opencode: out of scope for v1 (R14); isolation-gate equivalence is a separate evaluation.
- analytics parity path: adapter-provided session enumeration for analytics (KTD-10 follow-up).
- Hook execution engine: data-model exists on both backends; execution unwired everywhere.
