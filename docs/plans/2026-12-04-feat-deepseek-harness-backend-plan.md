---
title: DeepSeek Harness Desktop Backend - Plan
type: feat
date: 2026-12-04
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# DeepSeek Harness Desktop Backend - Plan

## Goal Capsule

Let a desktop user select DeepSeek Harness in a workspace, exchange messages, handle tool approvals, stop work, and reopen the same conversation. Use the pinned DeepSeek TypeScript SDK and CoMate's Node 24 sidecar (KTD1). The existing chat and workspace authorization contracts govern session access.

## Product Contract

### Problem Frame

CoMate can select Claude Code, Codex, or OpenCode as its Agent backend. A DeepSeek model connection alone would leave those backends in control of tools and sessions. This feature exposes the DeepSeek Harness runtime as an explicit desktop Agent backend.

### Requirements

- **R1** An operator can configure a trusted local installation of `@deepseek-ai/dsh-sdk-client@0.2.2-rc.5` and the official DeepSeek API key. CoMate identifies missing or incompatible setup before dispatch and shows a reason in Agent settings.
- **R2** A desktop user can choose DeepSeek Harness when starting a chat and use the existing composer, timeline, and stop action. The backend is locked after the first accepted message. It is selected per chat during the preview.
- **R3** The timeline shows user text, committed assistant text, and supported tool lifecycle events. One-shot approvals and structured questions use the desktop's existing interaction UI. Unavailable operations are denied without expanding privileges.
- **R4** Stopping closes only the current conversation's Harness process. The next send resumes the original session after process exit. Reopening displays persisted history without starting a model request.
- **R5** Credentials stay server-side. Native provider routing uses the workspace as its working directory, DSH's workspace-write policy and the isolated data directory owned by CoMate. Optional upstream session-log uploads and telemetry are disabled.
- **R6** Installed desktop builds use the Node 24 executable staged by CoMate. The external opt-in runtime can be upgraded separately. The current release artifacts do not grow by the complete DSH dependency tree.

### Acceptance Examples

- **AE1** With the pinned package and key configured, a DeepSeek chat starts, a text prompt receives committed text, and the same session continues after stop or app restart.
- **AE2** A tool approval can be denied or granted once. Declining a question or stopping during the prompt closes its pending interaction. Separate conversations cannot approve each other's work.
- **AE3** An absent runtime, missing key, mismatched package, or lost DSH session yields a visible error. Existing CoMate history remains readable, and a different engine never takes over the same chat.
- **AE4** New chats using existing backends work as before. Bot and scheduled sessions reject an explicit DeepSeek backend.

### Scope Boundaries

The preview covers desktop text input, generic tool cards, native approvals and questions, history and resume. CoMate's Browser, managed MCP, model picker, custom Provider routing, image input, session fork, scheduled execution, and native slash commands are deferred. Token deltas and per-turn cancel are unavailable on the pinned SDK wire.

## Planning Contract

### Key Technical Decisions

- **KTD1** Load the SDK from an explicitly configured absolute installation directory in the sidecar. Require the SDK and its resolved `@deepseek-ai/dsh` dependency to match `0.2.2-rc.5`. Pass a real on-disk binary module to the SDK. The packaged sidecar can launch its Node interpreter mode via `PKG_EXECPATH=PKG_INVOKE_NODEJS` in the child environment. This keeps the large third-party npm tree outside CoMate's app bundle.
- **KTD2** Use one SDK client and DSH process per active DeepSeek session. Use `session/prompt` for a durable enqueue receipt and `session/wait` for completion while subscribing to root-session notifications before dispatch. Stop closes and reaps that process. Resume only by the saved session ID in the same CoMate-owned DSH home.
- **KTD3** Keep model history with DSH and persist a bounded app history projection in CoMate SQLite. Use stable message IDs across the live and historical views, supported message blocks only, and storage scoped by the CoMate session ID. Use existing workspace/session ownership checks. History never opens the SDK process. Apply the existing session hide/delete policy to the projection.
- **KTD4** Enable native approval and user question requests with the SDK handshake. Bind requests to the owning root session. Approve only a correlated operation with known tool input. Treat cancellation and invalid or unknown requests as denial or dismissal. Use a minimal child environment, an app-owned profile patch and an isolated DSH home per CoMate session. Keep DSH in workspace-write and disable its independent session-log request contributor and OTel uploads.
- **KTD5** Add DeepSeek to the backend registry and selectors through the same routes used by desktop clients. Availability depends on the explicit local installation and key. Use the native official route in the preview, keeping generic Provider selection and app-wide default selection closed for DeepSeek. Track each unsupported capability through the existing capability contract.

### Evidence

- The registry and driver seams are in `src/server/services/agent-backends.ts` and `src/server/services/backend-driver.ts`. `src/server/services/chat-service.ts` owns backend binding, history dispatch and runtime creation. `src/server/services/codex-adapter.ts` shows how remote acknowledgements and normalized events reach the shared session runtime.
- Node 24 ships in `scripts/build-sidecar.ts`. The packaged runtime needs a real Node entry path and must be exercised with a built sidecar. See `docs/solutions/runtime-errors/packaged-sidecar-intl-segmenter-sigsegv.md`.
- The exact [TypeScript SDK](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/sdk/client/README.md), [SDK methods](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/sdk/protocol/README.md), [default profile](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/bundle/base/cordis.patch.yml), and [session log upload controls](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/session/session-log-deepseek/README.md) govern this integration.

## Implementation Units

### U1. Load and isolate the pinned runtime

- **Goal** Resolve the explicit install without shipping the npm dependency tree or trusting workspace-local modules.
- **Requirements** R1, R5, R6. Depends on the Node 24 toolchain upgrade.
- **Files** `src/server/services/deepseek-runtime.ts`, its test and any sidecar packaging changes established by the executable smoke check.
- **Approach** Validate package identities and versions and resolve the module on disk. Use the same loader in health checks and runtime startup. Keep credentials out of arguments and diagnostics. Verify Node interpreter launch on the packaged path, the fixed provider route, and the two distinct telemetry controls. Report setup errors without probing the official model service on every availability read.
- **Execution note** Exercise the actual package and a packaged representative before depending on a module-loading path.
- **Test scenarios** Wrong or missing versions, missing auth, valid version startup, private child environment, disabled telemetry, and packaged Node execution.
- **Verification** Focused resolver tests and no-credential real SDK initialization against an isolated app-owned profile.

### U2. Deliver turns, approvals and durable history

- **Goal** Implement the shared chat driver and history projection for the pinned SDK.
- **Requirements** R2–R5. Depends on U1.
- **Files** `src/server/services/deepseek-adapter.ts`, `src/server/services/deepseek-transcript.ts`, `src/server/services/backend-driver.ts`, `src/server/services/session-runtime.ts`, and `src/server/storage/sqlite-store.ts`, plus focused fixture tests.
- **Approach** Map the admitted prompt, committed assistant messages and generic tools to existing messages. Process frames in their original order and settle exactly once. Reject pending work on exit, isolate stop from idle closure, prevent late responses from an old worker from affecting its successor, and never retry a prompt after uncertain admission. Save the backend identity and persist normalized history for admitted messages before exposing success. Project only supported content, with no arbitrary plugin metadata. Use the existing shared approval and question UI contracts.
- **Test scenarios** Admission receipt, multiple committed assistant steps and tools, context restored with the same ID, stop while pending, immediate stop after admission, a competing or late result, question cancellation, and failed resume.
- **Verification** Deterministic pinned-protocol fixture covering the actual driver and stored history, plus real SDK handshake.

### U3. Expose the experimental desktop backend

- **Goal** Connect the driver with CoMate's session and Agent entry points.
- **Requirements** R1–R5. Depends on U1 and U2.
- **Files** `src/server/services/agent-backends.ts`, `src/server/services/chat-service.ts`, `src/server/routes/backends.ts`, `src/server/routes/chat.ts`, `src/server/services/provider-resolver.ts`, shared session types, and the matching client store, selectors and translations.
- **Approach** Add native availability and capability declarations, the explicit selection route, backend-aware history and unavailable state. Keep preview sessions desktop-scoped, bypass generic Provider resolution and construction of Claude/managed MCP options, and disable controls whose semantics are missing. Preserve the original app-level default and existing backend contracts.
- **Test scenarios** User can select the available backend in New Chat, restore a locked session, see setup errors, and switch an unstarted draft. Existing backend defaults, Provider compatibility, and automation routes continue on existing paths.
- **Verification** Type check and focused chat, backend-route, selector, and session tests.

### U4. Verify installation and document setup

- **Goal** Leave a repeatable opt-in setup and evidence for the preview.
- **Requirements** R1–R6. Depends on U1–U3.
- **Files** `CHANGELOG.md`, a short setup page under `docs/`, and a runtime verifier under `scripts/` or the existing packaged sidecar smoke suite.
- **Approach** Document the exact installation command, how to pass configuration to the desktop process, workspace permissions, and capability limits. Exercise an installed or equivalent packaged Node 24 sidecar. Run a real model turn only with an available user-provided credential or an explicitly local protocol fixture.
- **Test scenarios** Build and launch in Node 24, init/close using the real SDK, fixture interaction flow, and preserved transcripts when the runtime is removed.
- **Verification** `npm run check`, `npm run build:sidecar`, and the DeepSeek verifier. Record which platforms and live model credentials were available.

## Verification Contract

Use focused regressions before production changes where a contract already has coverage. Verify the DSH launch against its real pinned SDK and the rest of the conversation contract with deterministic fixtures. Verify the user-facing selector and history paths and the existing Claude/OpenCode/Codex regression suites. Builds and test sessions use temporary data directories.

## Definition of Done

DeepSeek is selectable when configured, works through the regular desktop chat API, honors one-shot interactions, and resumes the same session after an acknowledged stop. History can be viewed after restart and with the runtime missing. Backend failures fail closed, and other runtimes and published artifacts keep their existing paths. Setup is documented, applicable tests pass, and discarded launch experiments are absent from the diff.
