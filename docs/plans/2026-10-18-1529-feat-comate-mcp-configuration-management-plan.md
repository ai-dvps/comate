---
title: "Comate MCP Configuration Management - Plan"
type: feat
date: 2026-10-18
topic: comate-mcp-configuration-management
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
execution: code
---

# Comate MCP Configuration Management - Plan

## Goal Capsule

- **Objective:** 用户可以在 Comate 中接入和管理第三方 MCP 服务，并在切换 Agent 后端时继续使用已配置的服务。
- **Means:** Sidecar 持有上游连接，通过稳定 managed MCP 入口和会话版本协调接入后端（KTD3–KTD6）。
- **Product authority:** 以本文件 Product Contract 为产品行为依据，范围经用户于 2026-10-18 确认。
- **Open blockers:** 无已知产品或源码前置阻塞；实施时需完成 Planning Contract 的 Deferred Implementation Checks。

---

## Product Contract

### Summary

Comate 提供统一的第三方 MCP 配置管理，支持全局共享与工作区覆盖、本地与远程接入，以及手动凭据和 OAuth 认证。
Claude、Codex、OpenCode 使用同一套有效配置，已有会话在执行中的调用结束后应用变更。

### Problem Frame

第三方服务具有不同的启动与认证方式；用户希望统一维护它们，并保留工作区差异，避免切换后端时重复配置。

### Key Decisions

- **统一管理并覆盖三个后端。** 避免用户按后端重复维护服务。Governs R1, R17. (session-settled: user-directed — chosen over Claude-only delivery: MCP 配置应在三个 Agent 后端中可用。)
- **采用全局与工作区两级配置。** 共享通用服务，同时保留工作区差异。Governs R3–R6. (session-settled: user-directed — chosen over global-only or workspace-only configuration: 工作区需要追加或覆盖全局服务。)
- **本地与远程同时交付。** 不以接入位置缩小首版能力。Governs R9, R10. (session-settled: user-directed — chosen over local-only or remote-only support: 两类 MCP 都需可配置和使用。)
- **OAuth 纳入首版。** 远程服务的网页登录与授权维护属于接入能力。Governs R11–R13. (session-settled: user-directed — chosen over manually supplied credentials alone: 用户要求 OAuth 登录一起支持。)
- **全局服务共享授权。** 工作区需要其他账号时，通过覆盖建立独立授权。Governs R14, R15. (session-settled: user-directed — chosen over separate authorization in every workspace: 全局服务授权一次后供各工作区使用。)
- **已有会话也应用配置变更。** 切换发生在执行中的调用结束后。Governs R18–R20. (session-settled: user-directed — chosen over new-session-only or manually applied updates: 已有会话也应获得配置更新。)
- **采用已确认的管理与覆盖规则。** 同名完整覆盖、工作区禁用和删除后恢复继承，均在范围确认中获认可。Governs R2, R4–R8, R21–R23.

### Actors

- A1. **桌面用户：** 添加和管理服务，处理认证，查看当前工作区和会话的可用状态。
- A2. **Agent 后端：** Claude、Codex、OpenCode，使用 Comate 为桌面会话提供的有效服务配置。
- A3. **第三方服务：** 本地 MCP 进程、远程 MCP 服务及其 OAuth 授权服务。

### Requirements

**Management and configuration entry**

- R1. 用户在 Comate 内统一查看和管理自己配置的第三方 MCP 服务，配置在应用重启后保留。
- R2. 添加服务支持手动填写与粘贴常见的 `mcpServers` JSON 配置导入，两种方式支持相同的首版连接信息。
- R3. 用户可以选择全局或指定工作区作为配置范围，工作区有效服务由该工作区配置与全局配置共同决定。
- R4. 工作区与全局存在同名服务时，工作区条目完整替代全局条目，不逐字段合并连接参数或凭据。
- R5. 用户可以仅在当前工作区禁用继承的全局服务，此时不得回退启用同名全局条目。
- R6. 删除工作区覆盖或本地禁用记录后，恢复继承当前全局同名服务；全局条目不存在时，该服务不再出现在此工作区的有效配置中。
- R7. 服务支持编辑、启用、禁用和删除，各操作只修改其所属配置范围。
- R8. 无效字段、同一范围内的重名服务或无法解析的导入内容必须给出定位信息，并保留原有已保存配置。

**Connections and authentication**

- R9. 本地服务支持启动命令、独立参数和环境变量，参数边界应在填写、导入和实际启动之间保持一致。
- R10. 远程服务支持 URL 和自定义请求头，同时允许无需认证的服务接入。
- R11. 远程认证同时支持用户手动填写的 Token／请求头和符合 [MCP Authorization 规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) 的 OAuth 浏览器授权。
- R12. 首次 OAuth 授权被取消或失败时，服务保持未授权状态，并允许用户重新发起授权。
- R13. OAuth 凭据过期后按服务支持的能力续期，无法续期时显示需要重新授权，恢复前不得宣称服务可用。
- R14. 继承全局服务的工作区共享该全局条目的凭据与 OAuth 授权，单个工作区的服务禁用不撤销其他工作区的共享授权。
- R15. 工作区覆盖条目具有独立凭据与授权，覆盖后不得隐式复用同名全局条目的凭据。
- R16. Token、敏感环境变量、敏感请求头及 OAuth 凭据不得在日志、聊天或管理页面中明文回显，常规编辑不得把已隐藏的凭据误保存为空值。

**Backend coverage and existing sessions**

- R17. Claude、Codex、OpenCode 均能使用 R9–R15 定义的连接与认证能力，用户切换后端无需重新录入同一服务配置。
- R18. 有效配置发生变化时，新的桌面会话使用更新后的配置，受影响的已有桌面会话也应自动应用变更。
- R19. 会话有执行中的 MCP 调用时，等待这些调用完成后再切换配置；等待期间标记待应用，切换后新调用不得继续使用已被移除或替换的配置。
- R20. 配置保存与会话应用结果必须区分，应用失败时显示受影响的服务、会话或后端及可重试原因，不得把旧配置标记为已更新。

**Status and diagnosis**

- R21. 管理界面展示配置来源与是否被覆盖，并区分启用状态、连接状态、授权状态和会话待应用状态。
- R22. 用户可以主动测试连接并查看成功发现的工具列表，连接成功应以 MCP 握手和服务发现结果为依据。
- R23. 启动失败、网络失败、认证失败和配置错误应提供脱敏后的原因及恢复指引，某个服务不可用不得阻止用户管理其他服务。

### Configuration Resolution

此图说明 R3–R6、R14、R15 的配置来源与继承关系。

```mermaid
flowchart TB
    G[全局服务与共享授权] --> E[工作区有效服务]
    W[工作区追加或完整覆盖及独立授权] --> E
    D[工作区禁用记录] --> E
    E --> C[Claude 桌面会话]
    E --> X[Codex 桌面会话]
    E --> O[OpenCode 桌面会话]
```

同名匹配依据配置中的服务名；展示名称或服务 URL 不用于跨条目自动关联账号。
图中的三条会话路径共享产品能力要求，具体适配方式不由本文件指定。

### Key Flows

- F1. **添加并验证服务。** 用户选择全局或工作区范围，手动填写或粘贴 JSON；通过校验后保存，发起连接测试，查看发现的工具或错误原因。**Covers R1–R3, R8–R11, R16, R21–R23.**
- F2. **使用其他工作区账号。** 用户为继承的服务建立同名完整覆盖，填写独立凭据或完成独立 OAuth 授权；当前工作区使用覆盖条目。**Covers R4, R14, R15.**
- F3. **禁用并恢复继承。** 用户在工作区禁用全局服务；删除该禁用记录后，恢复继承；编辑和删除工作区覆盖也按对应的来源规则生效。**Covers R5–R7.**
- F4. **完成或恢复 OAuth 登录。** 用户发起授权，在浏览器完成登录后返回 Comate；取消、失败和后续过期分别展示相应状态，按需重试或重新授权。**Covers R11–R16, R21, R23.**
- F5. **更新已有会话。** 用户修改服务后，受影响会话显示待应用；执行中的调用完成后切换，新工具清单与配置同步生效，失败时保留可辨认的应用结果。**Covers R17–R20.**

此图说明 F5 的切换边界，不指定 Agent 后端的重连或恢复机制。

```mermaid
flowchart TB
    S[有效配置发生变化] --> B{有执行中的 MCP 调用?}
    B -->|有| P[显示待应用并等待调用完成]
    P --> A[应用更新后的配置]
    B -->|无| A
    A --> R{应用成功?}
    R -->|是| N[新调用使用更新后的配置]
    R -->|否| F[显示应用失败及重试原因]
```

### Acceptance Examples

- AE1. **全局配置跨工作区与重启保留。** 在全局添加服务并重启 Comate，未建立同名覆盖的两个工作区仍可使用它。**Covers R1, R3.**
- AE2. **完整覆盖与账号隔离。** 全局存在带 Token 的远程服务，工作区建立同名但不同 URL 的覆盖；工作区只使用覆盖字段，缺少独立认证时显示未授权，不发送全局 Token。**Covers R4, R15, R21.**
- AE3. **仅禁用当前工作区。** 两个工作区继承同一全局服务，其中一个工作区禁用它，另一个继续可用；禁用不得触发全局同名配置回退或共享账号退出。**Covers R5, R14.**
- AE4. **删除覆盖恢复继承。** 删除工作区覆盖或禁用记录后，使用当前全局配置；若全局服务此前已删除，则不再出现该有效服务。**Covers R6, R7.**
- AE5. **录入方式一致。** 分别通过手动填写和 JSON 导入配置带空格参数的本地命令与带请求头的远程服务，实际连接信息一致；同一范围的重名条目被指出，已保存配置不被覆盖。**Covers R2, R8–R10.**
- AE6. **错误导入不丢配置。** 粘贴无法解析或含无效字段的 JSON 后，用户看到具体错误，原有服务仍保留且可管理。**Covers R8, R23.**
- AE7. **手动凭据与无认证接入。** 一个远程服务通过用户填写的 Token 接入，另一个无需认证；连接测试分别完成握手并列出各自工具。**Covers R10, R11, R22.**
- AE8. **OAuth 取消、失败与恢复。** 用户取消登录或授权服务返回错误，Comate 不显示已授权；重新授权成功后，该条目可连接。**Covers R11, R12, R21, R23.**
- AE9. **OAuth 到期。** 有效授权到期时，支持续期且续期成功的服务继续可用；续期不被支持、失败或授权已失效时显示需要重新授权，重新授权后恢复连接。**Covers R13, R21, R23.**
- AE10. **共享授权与独立覆盖。** 全局服务授权一次，两个继承的工作区都可使用；其中一个建立覆盖并登录其他账号后，两个工作区分别使用自己的有效授权。**Covers R14, R15.**
- AE11. **编辑不泄露或清空凭据。** 保存凭据后重开管理界面，敏感值不明文回显；仅修改非敏感字段后服务仍能认证，诊断失败和授权失败的日志不含原始凭据。**Covers R16, R23.**
- AE12. **三个后端覆盖。** 对 Claude、Codex、OpenCode 分别验证本地环境变量服务、无认证远程服务、手动凭据远程服务和 OAuth 远程服务，均能发现并调用工具。**Covers R9–R11, R17, R22.**
- AE13. **空闲会话与新会话更新。** 修改全局服务后，新会话使用新配置，继承该条目的空闲已有会话自动更新；有独立同名覆盖的工作区不受该全局变更影响。**Covers R3, R4, R18, R21.**
- AE14. **调用完成后切换。** 会话正在执行一个较长的 MCP 调用时，用户修改、禁用或删除对应服务；该调用继续完成，期间显示待应用，切换后新调用使用新配置或无法再调用已停用的服务。**Covers R7, R18, R19, R21.**
- AE15. **保存成功但应用失败。** 配置保存成功后，某个已有会话的后端无法应用更新；界面显示该会话的应用失败及重试原因，不能把保存成功展示为所有会话均已生效。**Covers R20, R21, R23.**
- AE16. **服务故障互不遮蔽。** 一个本地命令不存在或远程服务不可达时，显示对应原因；其他服务仍能编辑和测试，工具列表不把旧发现结果当作本次连接成功。**Covers R21–R23.**

### Scope Boundaries

- 首版覆盖桌面聊天中的第三方 MCP 配置与使用；企微、飞书等机器人会话接入留待后续。
- MCP 服务市场、推荐目录和 MCP Apps 展示留待后续。
- OAuth 接入范围以 R11 引用的 MCP 标准授权为依据，不承诺为各厂商定制非标准登录适配。
- 本次不要求云端配置同步、多人共享管理或企业统一下发。

### Dependencies and Assumptions

- 本地命令需要用户机器具备对应程序和运行环境；远程服务需要网络可达，具体失败反馈遵循 R23。
- OAuth 续期依赖授权服务提供相应能力，服务端不给出可续期凭据时遵循 R13。
- 三个后端对配置应用和认证的能力需要分别验证；适配困难不能静默缩减 R17 或改变 R19 的用户行为。

### Outstanding Questions

原有规划输入已在下列决策中解决；没有保留 Resolve Before Planning 产品问题。

- 统一配置与秘密存储：KTD1、KTD2；OAuth 生命周期：KTD4，落实于 U1、U2、U4。
- 远程传输与 JSON 字段映射：KTD2、KTD3 及 High-Level Technical Design，落实于 U2、U3。
- 三后端注入、认证和清单刷新：KTD5、KTD6 及 Integration Contracts，落实于 U5、U6。
- 连续修改、并发和异常终止：KTD6，落实于 U6。
- 旧工作区配置、插件和内置服务兼容：KTD8，落实于 U1、U2、U5。
- 页面位置、来源与状态布局：KTD7，落实于 U7。

真实 binary 与各桌面平台的验证事项统一列于 Planning Contract 的 Deferred Implementation Checks。

### Sources and Research

- `CONCEPTS.md`：Comate 的通用 Agent 任务工作区定位；本需求沿用 Agent 后端和工作区等既有概念。
- [MCP Authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)：R11 的外部授权依据，查阅于 2026-10-18。
- [MCP Transports](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports)：远程协议兼容性调查的起点。

---

## Planning Contract

**Product Contract preservation:** restructured, no scope change；新增简短 Problem Frame，并将已解决的技术问题改为决策索引；R1–R23、A1–A3、F1–F5、AE1–AE16 及既有决策原文全部保留。

### Implementation Context

用户希望在 Comate 内完成通用 MCP 接入，并在切换工作区或 Agent 后端时保留可用的配置与认证。
当前三个适配器使用不同的配置入口，凭据传递和会话控制能力也不一致，因此仅增加配置表单不能完成这一目标。

### Research Baseline

下列结论来自静态源码和类型声明；真实运行结果由 Verification Contract 在实施时验证。

| 已核实的入口 | 现状与计划影响 |
| --- | --- |
| `package-lock.json` | MCP SDK 1.29.0、Claude Agent SDK 0.3.301、Codex 0.149.0、OpenCode SDK 1.18.23；先沿用锁定版本，不把最新网页等同于本地版本能力。 |
| `src/server/models/workspace.ts`、`src/server/storage/sqlite-store.ts` | 旧工作区条目只有 name、command、args，保存在工作区 JSON 列中；需要兼容导入新的独立存储。 |
| `src/server/services/chat-service.ts` | 当前将工作区本地配置与插件发现结果合并，并另行注入内置 MCP；新管理服务需要加入桌面路径，不能顺带扩展机器人权限。 |
| `src/server/services/codex-adapter.ts`、`src/server/services/codex-adapter.test.ts` | 当前明确排除环境变量和远程凭据，避免进入 Codex 持久历史；不能靠放开原始凭据字段实现 R17。 |
| `src/server/services/opencode-adapter.ts` | 当前只构造内置浏览器 MCP 连接；需增加统一入口和状态、刷新适配。 |
| `src/server/services/backend-driver.ts` | 已有后端控制边界，但缺少共同的 MCP 刷新操作；新增能力应落在此边界，避免核心层依赖伪造的 SDK 方法。 |
| `src/server/services/chat-service.ts`、`src/server/services/session-runtime.ts` | Provider 的已有重建机制等待整个会话不再忙碌，不能直接把它当作 R19 的调用完成边界。 |
| `src/server/services/mcp-http-router.ts` | 已有 MCP HTTP 路由每个 POST 建立临时服务，拒绝非 POST；需要另建支持通知与生命周期的管理入口，不修改内置路由的语义。 |
| `src/server/utils/credential-crypto.ts`、`src/server/services/github-auth.ts` | 已有加密凭据、本机密钥与脱敏错误模式，可复用；GitHub Device Flow 不作为通用 MCP OAuth 实现。 |
| `src/client/components/SettingsPanel.tsx`、`src/client/components/ManagementWorkspace.tsx` | 管理入口和工作区设置壳已存在；采用已有设置导航和控件，不另造一套管理应用。 |

### Key Technical Decisions

- KTD1. **独立 SQLite 存储拥有 MCP 配置。** 新建带稳定条目 ID、scope key、服务名、记录类型、修订号及加密连接材料的记录，使用同一数据库事务维护配置和范围修订号。全局 scope key 固定，工作区 key 包含工作区 ID；唯一约束覆盖 scope key 与服务名，避免 SQLite 的空值唯一性歧义。沿用 `credential-crypto`，不把密钥写进普通应用偏好 JSON。**Governs R1, R3–R8, R16.**
- KTD2. **先解析有效配置，再提供脱敏读模型。** resolver 按服务名执行 R4–R6，独立表达完整配置与工作区禁用记录；敏感材料只在服务端展开。写入契约明确保留、替换与清除凭据，省略字段表示保留，掩码不作为真实凭据保存。JSON 导入先整体校验再原子提交，未知字段给出路径错误；环境变量不做隐式字符串插值。**Governs R2–R8, R14–R16, R21.**
- KTD3. **Sidecar 统一持有上游连接，向每个桌面会话提供一个稳定的 managed MCP 入口。** 本地、Streamable HTTP、显式旧 SSE 连接由 MCP SDK 客户端负责；远程默认 HTTP，认证错误不触发传输降级。上游连接按会话、条目 ID、连接修订及工作目录隔离，只共享归属同一条目的 OAuth 材料。工具、提示词和资源以稳定条目 ID 与原始名称建立有界别名，发布前校验碰撞并保留完整来源映射；工具别名采用短摘要，确保三个后端的名称限制不会被原始长名称或 UUID 前缀突破。桥接转发后端支持的已协商能力、分页、进度、取消与清单通知，不伪造不支持能力。仅接受受支持的传输 URL scheme；远程重定向跨 origin 时不携带原认证头，OAuth 发现按 KTD4 绑定身份，仍允许用户显式配置合法内网服务。此选择解决三后端授权一致性；直接分别接入会重复授权，并破坏现有 Codex 凭据边界，因此不需要继续开发两套备选架构。**Governs R9–R11, R14–R17, R22, R23.**
- KTD4. **OAuthClientProvider 绑定配置条目和服务身份。** 采用 R11 的外部规范作为授权权威，SDK 承担协议实现，Comate 补齐加密持久化、浏览器启动、一次性回调与状态。绑定信息包含条目 ID、配置范围、服务资源 URL、授权服务 issuer 和凭据代次；URL 或授权身份改变时使旧发现信息、令牌与待完成授权失效。用户级授权共享不等于共享上游进程。回调使用仅监听本机的临时 listener，state 与 PKCE verifier 仅存于当前授权操作，过期、取消、删除条目或代次变化后拒绝旧回调。令牌刷新按授权归属串行化，不自动重放已经发出的业务工具调用。**Governs R11–R16, R23.**
- KTD5. **后端仅接收本机会话连接和环境变量名。** managed 入口使用现有会话能力令牌体系新增独立 audience，复用同次 runtime 创建的 task capability，避免再次 mint 使浏览器能力失效。令牌校验绑定会话、工作区及 runtime 代次，且只允许桌面会话访问；Token 只在子进程环境中传递。Codex 用 `env_http_headers` 读取引用，Claude/OpenCode 用各自受控连接配置；新的 managed 路径禁止向后端传入上游原始 env、headers 或 OAuth Token，既有插件路径按 KTD8 保持其原有所有权。环境、异常和进程诊断必须对本机令牌与上游凭据统一脱敏。**Governs R16, R17, R21–R23.**
- KTD6. **会话配置更新采用目标版本、调用租约与应用回执。** 每次影响有效配置的提交产生目标版本；受变更影响的服务在切换期间将新调用排队，无关服务继续执行；旧版本的已派发调用持有租约直至结果、取消或明确失败。旧租约清零后切换连接与工具映射，通知后端刷新清单；只有后端确认所需清单版本后才发布 applied 并恢复排队调用。多次修改合并到最新目标，晚到回执不得覆盖新目标。保存、上游连接和每个后端应用失败分开记录；已有 Provider 重建只作为空闲会话的兼容恢复手段。**Governs R18–R23.**
- KTD7. **设置中增加 MCP 页面，配置与会话状态分别显示。** 在 `SettingsPanel` 现有导航下增加 MCP 项，提供全局／工作区选择、来源与覆盖标记、服务编辑和连接详情；未选工作区时仍可管理全局服务。普通读取和 Zustand store 只保存脱敏元数据，秘密输入只留在当前编辑草稿并在成功提交后清除。列表覆盖首次加载、无服务、部分失败和整体读取失败状态；无服务时提供添加／导入入口，读取失败时不把缓存展示成最新连接结果。服务端是持久状态权威，不把配置或凭据存进 localStorage。**Governs R1–R8, R16, R20–R23.**
- KTD8. **桌面配置迁移与插件兼容在一个解析边界完成。** 首次迁移保留旧工作区本地服务的名称、命令、参数和工作目录，记录迁移版本，避免重复导入；新桌面路径不再直接消费旧 JSON。旧字段暂留给已有兼容／机器人路径，设置保存移除旧 MCP 整包回写。用户有效条目优先于同名插件条目，工作区禁用也阻止插件同名回退；内置浏览器、定时任务等保持独立系统入口。插件发现继续沿用现有来源顺序，不扩展为插件远程管理。**Governs R1, R3–R8, R17, R23.**

### High-Level Technical Design

**Component topology — KTD1–KTD5。** 管理 API 和三个后端使用同一解析结果；桥接是业务调用的数据路径，管理 API 不向模型提供凭据。

```mermaid
flowchart TB
    UI[MCP 设置页] --> API[受保护的管理 API]
    API --> REG[配置存储与 resolver]
    REG --> DB[SQLite 与加密连接材料]
    REG --> COORD[会话配置协调器]
    COORD --> GW[每会话 managed MCP 入口]
    C[Claude] --> GW
    X[Codex] --> GW
    O[OpenCode] --> GW
    GW --> UP[按会话隔离的上游 MCP 客户端]
    UP --> LOCAL[本地 stdio 进程]
    UP --> REMOTE[远程 HTTP 或 SSE]
    UP --> AUTH[按配置归属的 OAuthProvider]
```

**Persistent relationships — KTD1、KTD2、KTD4。** 表名和最终列名可随现有存储风格调整；唯一性、归属和修订信息必须保留。

```mermaid
erDiagram
    MCP_SCOPE ||--o{ MCP_ENTRY : contains
    MCP_ENTRY ||--o| AUTH_BUNDLE : owns
    MCP_ENTRY ||--o{ SESSION_BINDING : resolves_to
    MCP_SCOPE {
        string scope_key
        int revision
    }
    MCP_ENTRY {
        string id
        string name
        string record_kind
        int revision
        string encrypted_connection
    }
    AUTH_BUNDLE {
        string encrypted_material
        string service_identity
        int credential_generation
    }
    SESSION_BINDING {
        string session_id
        string runtime_generation
        string desired_revision
        string applied_revision
    }
```

SESSION_BINDING 表示运行期关系，默认在内存维护；重启后从当前配置重建，不恢复旧活跃连接。

**Import and secret data flow — KTD2。** 导入框可使用原始输入，但保存后的页面读取不返回原始秘密。

```mermaid
flowchart TB
    IN[表单或 mcpServers JSON] --> V[严格字段与重复名称校验]
    V --> N[规范化 argv 与连接类型]
    N --> SEC[分离并加密秘密材料]
    SEC --> TX[单事务写入配置和修订]
    TX --> DTO[构造脱敏读模型]
    DTO --> VIEW[服务列表与状态]
    TX --> DIFF[计算受影响会话]
```

JSON 基线字段为本地 `command`、`args`、`env`，远程 `type`、`url`、`headers`，以及显式 OAuth 选项；不把其他客户端专有的模板表达式当作可执行插值。
需要预注册的 OAuth 服务允许填写服务方提供的 client ID、可选 client secret 或 client metadata URL，秘密字段遵循 KTD2、KTD4。
不新增托管 client metadata 的公网基础设施；SDK 不能自动注册且没有可用客户端信息时，显示需要补充注册信息。

**OAuth protocol sequence — KTD4。** 常规管理 API 保持现有桌面鉴权，浏览器回调由独立临时 listener 接收。

```mermaid
sequenceDiagram
    participant U as 桌面用户
    participant A as MCP 管理 API
    participant P as OAuthProvider
    participant B as 系统浏览器
    participant S as 授权服务
    U->>A: 发起指定条目的授权
    A->>P: 建立绑定条目和代次的授权操作
    P->>S: 发现并选择标准注册机制
    P-->>U: 返回授权 URL 与操作状态
    U->>B: 通过现有桌面桥打开 URL
    B->>S: 登录并批准
    S->>P: 回调本机 listener
    P->>P: 校验 state、issuer、PKCE 与当前代次
    P->>S: 交换令牌
    P->>A: 保存加密材料并更新授权状态
    A-->>U: 可连接或需处理的脱敏错误
```

**Runtime transition states — KTD6。** 服务级连接结果与会话级 applied 是不同的状态，不以一张“已连接”状态代替两者。

```mermaid
stateDiagram-v2
    [*] --> Applied
    Applied --> Pending: 有效配置改变
    Pending --> Draining: 已派发调用仍有租约
    Pending --> Applying: 无旧调用
    Draining --> Applying: 旧租约清零
    Applying --> Applied: 新连接与清单刷新确认
    Applying --> Failed: 连接或后端应用失败
    Failed --> Applying: 用户重试或新的目标版本
    Pending --> Pending: 合并连续修改
    Draining --> Draining: 合并连续修改
    Applied --> Closed: 会话关闭
    Pending --> Closed: 会话关闭
    Draining --> Closed: 会话关闭
    Applying --> Closed: 会话关闭
    Failed --> Closed: 会话关闭
```

**Connection lifecycle — KTD3、KTD6。** 一个旧版本的连接只能在最后一个已派发调用结束后释放，配置变更不主动中止该调用。

```mermaid
flowchart TB
    RES[解析目标配置] --> PREP[准备新连接及工具映射]
    PREP --> WAIT[等待旧调用租约清零]
    WAIT --> SWITCH[交换当前会话映射]
    SWITCH --> REFRESH[通知并确认后端清单]
    REFRESH --> RELEASE[释放旧连接与子进程]
    RELEASE --> DONE[发布 applied 并继续新调用]
```

失败时按 KTD6 维持显式 failed/pending，只阻止受影响服务的未更新映射接收新调用；已经返回的业务调用不重放。
长时间挂起的旧调用持续显示待应用，用户正常取消该调用后才继续切换，不新增配置更新超时强杀机制。

**API authority boundary — KTD2、KTD5。** 下面的判断是不同入口的鉴权规则，不能用持有任意 session token 代替桌面管理权限。

```mermaid
flowchart TB
    REQ[收到请求] --> KIND{请求入口}
    KIND -->|管理 API| DESK{现有桌面鉴权通过?}
    DESK -->|是| WRITE[校验 scope、版本和 DTO]
    DESK -->|否| DENY[拒绝请求]
    KIND -->|managed MCP| CAP{audience 与会话代次有效?}
    CAP -->|否| DENY
    CAP -->|是| SNAP{属于当前桌面会话的有效映射?}
    SNAP -->|否| DENY
    SNAP -->|是| CALL[租约内执行上游请求]
    KIND -->|OAuth 回调| AUTH{一次性操作绑定有效?}
    AUTH -->|否| DENY
    AUTH -->|是| TOKEN[按授权操作完成令牌交换]
```

### Integration Contracts

| 边界 | 采用的契约 | 具体限制 |
| --- | --- | --- |
| 管理 API | 在现有保护链后新增 `/api/mcp`，支持按 scope 列表／写入／删除／导入、effective、test、tools 和 OAuth 操作。 | DTO 包含条目修订与脱敏凭据元数据；已保存的 env／headers 值、可能带秘密的 argv 值及 URL 查询信息仅返回存在标记或安全摘要，编辑支持原值保留或显式整体替换。写入使用预期修订，冲突返回可辨认的 409，不覆盖另一个窗口的变更。 |
| 会话状态 | 按 session/runtime 代次返回 desired、applied、连接／授权／应用状态和脱敏错误。 | 沿用现有 SSE 与重连恢复模式；页面重新进入时以管理 API 的当前快照恢复状态。 |
| MCP HTTP 入口 | 新增 `/mcp/managed/:sessionId`，支持已协商的 POST、GET 通知流和 DELETE 生命周期。 | 在现有 Host 防护之后按 KTD5 独立验证能力，不暴露公共管理操作，不把此路由混入旧 stateless router。 |
| Claude | 使用稳定 managed 连接，接收清单通知；必要时调用锁定 SDK 的 `setMcpServers`／reconnect 控制完成刷新。 | 调用动态更新时保留内置和已有合法连接，不能把空映射当作移除插件 MCP 的可靠方式。 |
| Codex | stable managed endpoint 配合 `env_http_headers`；清单通知与 `config/mcpServer/reload` 用于刷新，查询 status 时传 threadId 并处理分页。 | 保留原始凭据排除规则；最新官网说明以仓库生成协议和锁定 binary 为准，不能写用户全局 `config.toml` 来刷新某个工作区。 |
| OpenCode | stable remote MCP 配置关闭其上游 OAuth，使用 `POST /mcp`、connect／disconnect 和状态接口刷新。 | 每会话已有独立 serve，所有调用保持目录 scope 与现有 Basic auth；不得让服务自己再发起一轮第三方 OAuth。 |
| 共享类型 | 在 `@comate/api-contracts` 增加配置输入、脱敏视图、授权操作和应用回执。 | 外部输入严格校验；客户端和后端适配器不直接依赖存储密文结构。 |

各后端的清单刷新都需由 U5、U8 的真实协议用例确认，返回普通 RPC 成功不等于工具清单已生效。
同一会话重建后旧能力立即失效；配置变化本身不重新 mint runtime capability。

### Compatibility and Migration

按 KTD8 将每个工作区的旧本地条目导入工作区 scope，迁移与版本标记在同一事务中完成。
旧数据包含同名重复项时保留现有加载行为中的最后有效条目，并保留原始旧 JSON 供诊断；不把旧条目自动扩大为全局配置。
迁移后旧字段不再是桌面配置权威：未改变旧值的历史设置请求允许继续保存其他字段，尝试修改旧 MCP 字段时返回清晰的迁移提示，避免悄悄覆盖新配置。
机器人仍沿用原有配置路径，不继承新全局条目或新 OAuth 授权。
现有显式桌面配置对插件的同名优先级在 resolver 中继续表达，不能在后端的第二次插件发现中绕过；实施时核对 SDK `skipMcpDiscovery` 与宿主发现的所有权，保持其他插件组件可用。
工作区删除时清理其配置和独立授权；全局服务不因工作区删除而删除。
新增表和迁移标记采用增量方式，完成此版本前不删除旧 JSON 列，不把“保留旧列”当作回滚新配置的方案。

### Alternatives Considered

- **让三个后端各自直连并维护 OAuth：** API 调用更少，但会重复授权，凭据流向与 Codex 当前边界冲突，且配置状态难以统一；不采用。
- **每次保存都重建整个 Agent 会话：** 可复用 Provider 重建代码，但等待整个任务结束或直接打断任务都不能单独证明 R19；仅保留空闲时的恢复用途。
- **直接改写各后端的全局配置文件：** 容易影响 Comate 外的会话及其他工作区；不采用。
- **稳定 managed 入口和宿主连接管理：** 需要命名空间与协议转发，但将授权、隔离和更新归属集中到现有 sidecar；采用 KTD3–KTD6。

### System-Wide Impact

- **权限与凭据：** 管理 API 使用已有桌面保护链；模型取得的 MCP 调用能力不能写管理配置、启动 OAuth 或读取全局凭据。三个后端的工具调用仍经过已有许可通道。
- **模型上下文：** 聚合工具保留清晰的服务与工具描述，事件展示能映射回原始来源；不新增让模型绕过管理权限的自配置工具。
- **会话：** 新增的版本协调只处理桌面 managed MCP；用户消息、审批、后台任务和已有 SSE 恢复语义不被配置更新清空。
- **进程：** 上游 stdio 进程的 cwd 取所属会话工作区目录，采用明确 argv 而非 shell 拼接；仅接收必要的基础环境及此条目显式 env，不能继承其他 Provider 和 Bot 的秘密。
- **持久化：** MCP 写入和迁移使用 SQLite 事务；客户端只消费服务端修订，不以 localStorage 快照覆写配置。

### Risks and Dependencies

| 风险 | 决策与实施证据 |
| --- | --- |
| 锁定后端对运行中工具清单更新的语义不同 | U5 优先建立真实后端协议证明，U8 覆盖长调用后移除／新增工具；不能将 R19 改成“下一轮才生效”。 |
| SDK 1.29.0 与引用规范的校验差异 | U4 对授权回调、issuer 和 resource 绑定逐项验证；缺少的校验由宿主补齐，必要的 SDK 更新须固定到兼容版本并重验桥接协议。 |
| 连续修改与晚到 OAuth 回调把旧账号装回新 URL | KTD4、KTD6 同时检查配置、凭据和 runtime 代次，旧操作的结果不能写入新身份。 |
| 桥接协议转发改变工具结果或取消语义 | U3 传递结构化结果、二进制／资源引用元数据、进度和取消；没有结果证据时不把传输重试当成业务调用可重试。 |
| 迁移或旧设置回写丢失配置 | U1、U2、U7 验证旧记录幂等迁移、事务失败恢复和历史 payload 的兼容分支。 |
| 原始凭据或本机能力进入诊断和历史 | U2、U4、U5、U8 使用特征明显的测试凭据检查 API、日志、子进程配置和后端历史，而不是仅测试一个掩码函数。 |
| 本机中转在不同平台或沙箱中不可达 | U8 覆盖 Electron／sidecar 生产形态；沿用仓库 loopback 经验，不以开发模式可连接代替打包和沙箱验证。 |

若锁定版本无法满足 R17 或 R19，实施必须报告具体不兼容证据并停止相应交付，不静默缩减产品范围。
这属于执行时的兼容性验证，不是已证实的产品阻塞。

### Deferred Implementation Checks

- **Deferred to Implementation：** 锁定 binary 的实际清单刷新时点由 U5、U8 的真实协议用例确定。
- **Deferred to Implementation：** 系统浏览器回调、stdio 进程和 loopback 连接在各桌面平台及打包形态的表现由 U8 验证。
- **Deferred to Implementation：** SDK 对 R11 引用规范所需的补齐量及最终资源关闭细节在 U3、U4、U8 中确定。

这些事项必须带证据完成，不能在未验证前宣称 R17、R19 已实现。

### Considered and Not Built

- 不增加工具调用的自动重试与写操作补偿；现有调用是否完成由 MCP 结果判定，连接恢复不能证明重放安全。
- 不自动扫描或改写用户在其他客户端维护的 MCP 配置；手动 JSON 导入覆盖本次迁移之外的接入需求。
- 不新增通用秘密扫描平台、MCP 市场、管理配置的模型工具或新的公网 OAuth 托管服务；本次只完成已确认的凭据隔离与标准接入路径。

---

## Implementation Units

### U1. Persist scoped configuration and migrate existing workspaces

**Goal:** 建立 KTD1、KTD8 所需的配置权威与可重复迁移。

**Requirements:** R1, R3, R6–R8, R16；A1；AE1, AE4。

**Dependencies:** 无。

**Files:** 新增 `packages/comate-api-contracts/src/mcp.ts`、`src/server/storage/mcp-config-store.ts`、`src/server/storage/mcp-config-store.test.ts`；修改 `packages/comate-api-contracts/src/index.ts`、`src/server/storage/sqlite-store.ts`、`src/server/storage/migration.test.ts`。

**Approach:** 为完整条目和禁用记录定义可校验的写入形状；在现有数据库初始化链增加表和事务方法，由 `SqliteStore` 内部把同一数据库句柄交给 MCP 仓储，服务层只取得受限仓储操作而非公开 db；接入 `credential-crypto`；按 Compatibility and Migration 导入旧工作区记录并标记版本，不引入第二个数据库连接权威。

**Patterns to follow:** `src/server/storage/sqlite-store.ts` 的增量迁移与事务、`src/server/services/github-auth.ts` 的密文持有方式。

**Execution note:** 先补旧记录迁移、重开数据库与错误回滚的特征测试，再修改存储初始化链。

**Test scenarios:**

1. Covers AE1. 全局与两个工作区同名记录分别保存，重开数据库后范围、ID 和修订保持一致。
2. Covers AE4. 删除工作区记录不删除同名全局记录，删除工作区只清理本工作区授权。
3. 含空格参数和历史重复名称的旧记录迁移后保留实际生效值；重复初始化不重复导入。
4. 导入中途约束失败时整笔事务回滚；损坏旧记录被定位，不能静默丢弃其余原始数据。
5. 数据库和普通读取模型中不存在测试明文秘密；解密失败作为可辨认错误，不写空值替代。

**Verification:** 迁移前后服务内容可核对，配置可持久化，失败后原始记录仍可恢复。

### U2. Resolve effective services and expose protected management APIs

**Goal:** 将 KTD2、KTD8 解析规则落实到唯一服务层与读写接口。

**Requirements:** R2–R8, R14–R16, R21, R23；F1–F3；AE2–AE6, AE11。

**Dependencies:** U1。

**Files:** 新增 `src/server/services/mcp-config-service.ts`、`src/server/services/mcp-config-service.test.ts`、`src/server/routes/mcp.ts`、`src/server/routes/mcp.test.ts`；修改 `src/server/server-main.ts`、`src/server/routes/workspaces.ts`；补充 `packages/comate-api-contracts/src/mcp.ts`。

**Approach:** 构建有效配置 resolver、导入验证与脱敏 DTO；按 Integration Contracts 挂载 API，并用修订保护并发写入；处理旧设置 payload、插件同名优先级和 workspace 删除清理，秘密更新使用显式操作语义。

**Patterns to follow:** `src/server/routes/settings.ts` 的依赖注入路由工厂，`src/server/routes/workspaces.ts` 的敏感读模型过滤及现有 Host／Origin／能力保护链。

**Test scenarios:**

1. Covers AE2–AE4. 完整覆盖、禁用、删除恢复继承及全局已不存在四种分支得到正确 effective 集合。
2. Covers AE5, AE6. 两种录入方式产生相同配置；无效类型、未知字段和重复名称使整次导入失败，旧配置保留。
3. Covers AE11. 省略秘密字段保留原值；显式替换和清除分别生效；客户端掩码不能作为新秘密保存。
4. 两个窗口按同一修订写入时仅先提交者成功，后提交者收到 409 和可重新读取的当前修订。
5. 未授权来源、其他 scope 和模型调用能力不能访问管理写入或读取秘密；兼容的旧设置保存不覆盖新 MCP 记录。

**Verification:** 同一 API 的 resolver 结果能被 UI 和会话使用，所有正常响应与错误响应均脱敏。

### U3. Host upstream clients and the stable managed MCP gateway

**Goal:** 实现 KTD3、KTD5 的连接与协议数据路径。

**Requirements:** R9, R10, R16, R17, R22, R23；A2, A3；F1；AE5, AE7, AE16。

**Dependencies:** U1, U2。

**Files:** 新增 `src/server/services/managed-mcp-client.ts`、`src/server/services/managed-mcp-gateway.ts`、`src/server/services/managed-mcp-gateway.test.ts`、`src/server/services/managed-mcp-client.test.ts`；修改 `src/server/server-main.ts`、`src/server/services/session-capability-service.ts`、`src/server/services/session-capability-service.test.ts`。

**Approach:** 以 SDK Client 和可维持会话的 HTTP Server transport 构建 gateway；实现命名空间映射、协议能力转发、上游持有和关闭边界；会话能力 audience 与现有 runtime task mint 在同一次创建中协调。连接测试直接使用同一客户端实现，不经过模型、不执行业务工具。

**Patterns to follow:** `src/server/services/browser-mcp-http.ts` 的会话依赖与鉴权边界；仅复用模式，不复用 `mcp-http-router.ts` 的临时 POST 生命周期。

**Test scenarios:**

1. Covers AE5, AE7. stdio argv 和 env 以及 HTTP 请求头到达对应上游，握手与分页工具发现完整。
2. Covers AE16. 一个上游失败时其他条目仍可管理和测试，返回结构化错误而非虚构空工具清单。
3. 两个工作区存在同名或长名称的工具、提示词和资源时别名有界且映射稳定，人工构造的摘要碰撞会被拒绝发布；资源引用能往返解析。
4. 进度、取消、结构化工具结果和工具列表通知经过桥接保持关联；不支持的服务端请求得到明确协议错误。
5. 错误 audience、不同 session、旧 runtime 代次、机器人会话均被拒绝；新增 managed audience 不撤销同 runtime 的浏览器能力。
6. stdio 子进程不继承其他 Provider／Bot 凭据，连接关闭后子进程和 GET 通知流均被释放；跨 origin 重定向不携带原始认证头。

**Verification:** 使用真实本地 MCP fixtures 完成双向协议交互，发现过程与执行过程可分别观测。

### U4. Own OAuth authorization and refresh by configuration identity

**Goal:** 实现 KTD4 的一次授权、持久化和恢复路径。

**Requirements:** R11–R16, R21, R23；F2, F4；AE8–AE11。

**Dependencies:** U1, U2, U3。

**Files:** 新增 `src/server/services/mcp-oauth-service.ts`、`src/server/services/mcp-oauth-service.test.ts`、`src/server/services/mcp-oauth-provider.ts`；修改 `src/server/routes/mcp.ts`、`src/server/routes/mcp.test.ts`、`src/server/services/managed-mcp-client.ts`；复用 `src/client/lib/desktop-api.ts` 与 `src/server/utils/credential-crypto.ts`。

**Approach:** 用 SDK OAuthClientProvider 建立条目绑定；提供开始、查看和取消授权操作，使用临时本机 listener 接收授权回调；将令牌、客户端注册信息、身份与凭据代次原子保存，接入按归属单次刷新的协调机制。

**Patterns to follow:** `src/server/services/github-auth.ts` 的可注入 fetch／clock、密文与脱敏错误，系统浏览器通过已有 desktop bridge 打开。

**Test scenarios:**

1. Covers AE8. 首次授权成功、用户拒绝、窗口未完成后超时和主动取消均产生准确状态，授权 code 不进入日志。
2. Covers AE9. 并发到期请求只进行一次刷新；没有 refresh token、invalid_grant 或 refresh token 轮换失败时正确要求重新授权。
3. Covers AE10. 两个工作区继承同一授权，建立同名覆盖后使用独立身份；禁用其中一个不撤销共享凭据。
4. 错误 state、重复 code、issuer 不匹配、条目删除或 URL 更新后的旧回调不能写入令牌。
5. 缺少动态注册能力时可使用预注册客户端信息；SDK 未覆盖的规范校验由宿主测试证明。
6. Covers AE11. 请求错误、回调错误、Token endpoint 返回异常内容及保存失败均不明文回显秘密。

**Verification:** 使用受控 OAuth 服务完成端到端回调与续期，不依赖真实第三方账号或网络来证明状态机。

### U5. Integrate all three backend drivers and prove refresh semantics

**Goal:** 完成 KTD5 所需的协议适配，并尽早发现锁定后端的实际限制。

**Requirements:** R16–R20, R22；F5；AE11, AE12, AE15。

**Dependencies:** U3, U4。

**Files:** 修改 `src/server/services/backend-driver.ts`、`src/server/services/sdk-client.ts`、`src/server/services/codex-adapter.ts`、`src/server/services/codex-app-server-manager.ts`、`src/server/services/opencode-adapter.ts`、`src/server/services/chat-service.ts`；补充 `src/server/services/codex-adapter.test.ts`、`src/server/services/opencode-adapter.test.ts`，新增 `src/server/services/managed-mcp-backend-contract.test.ts`、`scripts/verify-managed-mcp-backends.ts`。

**Approach:** 在 BackendDriver 控制边界加入 managed MCP 的清单刷新和应用回执，提供稳定命名的入口；按 Integration Contracts 分别转换配置、读取状态和处理分页。将 managed 工具映射回源服务用于事件展示，保持审批路径不变。先通过锁定二进制证明 native 清单通知／刷新路径，再供 U6 使用，禁止把 HTTP/RPC 成功当作清单已刷新。

**Patterns to follow:** `src/server/services/codex-adapter.test.ts` 的原始凭据排除契约、`src/server/services/opencode-server-manager.ts` 的每会话隔离和认证，以及 `scripts/verify-codex-app-server.ts` 的协议验证方式。

**Execution note:** 在批量接入 UI 前，使用 fixture 和受控模型响应验证三个真实 runtime；发现不兼容时先修适配，不能跳过失败后端。

**Test scenarios:**

1. Covers AE12. 三个 runtime 分别发现并执行 stdio、无认证 HTTP、手动认证和 OAuth 服务的工具。
2. Covers AE11. 后端配置、生成历史和捕获的 stderr 不包含上游测试秘密；Codex 只取得环境变量名和本机入口。
3. 后端分页状态包含后续页工具，缺少连接证据或 auth 尚未完成时不能统一标记 connected。
4. Covers AE15. 后端刷新报错或返回旧清单时产生应用失败／待应用，不发布成功回执。
5. managed 列表变化不移除浏览器、定时任务和合法插件连接，事件与权限仍显示正确的源工具身份。

**Verification:** 提交三个锁定 runtime 的协议结果，包含新增、移除与清单刷新证据；仅 mock 配置对象不构成本单元通过。

### U6. Coordinate call-boundary changes for existing sessions

**Goal:** 实现 KTD6，而非等待 Provider 的整轮重建。

**Requirements:** R18–R23；F5；AE13–AE15。

**Dependencies:** U2, U3, U5。

**Files:** 新增 `src/server/services/mcp-session-coordinator.ts`、`src/server/services/mcp-session-coordinator.test.ts`；修改 `src/server/services/session-runtime.ts`、`src/server/services/chat-service.ts`、`src/server/services/managed-mcp-gateway.ts`、`src/server/types/message.ts`、`src/client/types/message.ts`；新增 `src/server/services/__tests__/managed-mcp-session-updates.test.ts`。

**Approach:** 将调用租约放在真实 gateway 派发路径，持有 desired/applied 两套快照和会话代次；保存后只标记有效配置发生变化的桌面会话，串行执行切换并将结构化状态发布到现有 SSE。刷新完成前不把新调用放进旧连接；销毁会话时取消待应用操作并释放资源。

**Patterns to follow:** `chat-service.ts` 的 runtime 去重与 rebuild epoch 只借用版本防陈旧思想；SSE 状态恢复遵循现有 `sse-emitter.ts` 和会话快照模式。

**Test scenarios:**

1. Covers AE13. 全局更新只影响继承该条目的已有会话，独立覆盖会话不被重建，新会话使用最新配置。
2. Covers AE14. 两个并行长调用未结束时保存配置，旧结果正常返回；租约清零后切换，新调用不能进入被移除服务。
3. 连续三次修改与一个晚到应用回执竞争，最终 applied 只能对应最新目标；已关闭会话不能被回执重新激活。
4. Covers AE15. 某后端应用失败时其他会话可成功，同会话的无关服务也可继续调用；失败服务显示实际修订并允许重试，不重放已完成业务调用。
5. 工具取消、传输明确失败、后台 MCP 调用和审批后才派发的调用按真实租约计数，不以聊天流是否结束作为调用完成条件。
6. SSE 丢失后页面重新读取快照能恢复待应用和失败状态，不重复提交配置更新。

**Verification:** 测试可观测每一次真实上游调用的版本和完成顺序，证明保存、排空、刷新和 applied 的先后关系。

### U7. Add the scoped MCP management page

**Goal:** 让用户通过现有设置完成 F1–F4 并理解 R20 的应用结果。

**Requirements:** R1–R8, R11–R16, R20–R23；A1；F1–F4；AE2–AE11, AE15, AE16。

**Dependencies:** U2, U3, U4, U6。

**Files:** 新增 `src/client/components/McpSettingsPage.tsx`、`src/client/components/McpServerEditor.tsx`、`src/client/stores/mcp-store.ts`、`src/client/components/McpSettingsPage.test.tsx`、`src/client/stores/mcp-store.test.ts`；修改 `src/client/components/SettingsPanel.tsx`、`src/client/components/SettingsPanel.workspace.test.tsx`、`src/client/i18n/en/settings.json`、`src/client/i18n/zh-CN/settings.json`。

**Approach:** 在设置页嵌入范围选择与服务列表；编辑器以 argv 独立项和请求头／env 键值项录入，JSON 导入展示字段错误。继承条目引导建立完整覆盖或工作区禁用；脱敏连接详情与按会话的应用状态分开显示。服务端 scope 和修订绑定异步请求，切换工作区后不能写入旧响应。

**Patterns to follow:** `SettingsPanel` 的设置壳、国际化和工作区未保存编辑处理；secret 输入不进入持久 Zustand，旧 workspace 表单移除 MCP 旧字段整包回写。

**Test scenarios:**

1. Covers AE2–AE4. 切换全局和工作区时展示正确来源，覆盖、仅本工作区禁用、删除恢复继承作用于所选范围。
2. Covers AE5, AE6. 表单和 JSON 均可配置两类服务，argv 中空格保留，字段错误可定位且不清空原列表。
3. Covers AE8–AE11. OAuth 开始、取消、过期和重新授权状态明确；隐藏凭据在普通编辑后保留，成功保存后清理临时秘密草稿。
4. Covers AE15, AE16. 配置保存成功与某会话应用失败同时可见，连接失败仍能编辑、删除或测试其他条目。
5. 全局入口在没有选定工作区时仍可用；快速切换工作区时晚到响应不覆盖当前列表，冲突提示不会自动重试覆盖他人修改。
6. 键盘操作、表单标签、错误关联和授权状态提示可访问，中英文文案均覆盖新增状态；首次加载、零条目和读取失败均有可执行入口，旧缓存不冒充最新状态。

**Verification:** 组件测试覆盖状态和交互，浏览器验收可从添加到真实工具调用完整完成；不以静态截图代替行为验证。

### U8. Verify the complete matrix and document operation

**Goal:** 将每个后端、认证方式和更新边界接成可重复的整体验收。

**Requirements:** R1–R23；F1–F5；AE1–AE16。

**Dependencies:** U1–U7。

**Files:** 新增 `scripts/fixtures/managed-mcp-fixture.ts`、`scripts/fixtures/managed-mcp-oauth-fixture.ts`、`scripts/verify-managed-mcp.test.ts`、`src/client/components/McpSettingsPage.browser.test.tsx`、`docs/operations/comate-mcp-configuration.md`；扩展 `scripts/verify-managed-mcp-backends.ts`、`package.json` 的对应验证入口，按需补充 `scripts/build-sidecar.ts` 的资源清单。

**Approach:** 提供可控制长调用、工具清单变化、认证和错误的本地 fixtures；通过真实 runtime 与 sidecar 验证三后端矩阵，使用受控模型响应驱动调用，常规验收不依赖付费模型或用户第三方账号。将桌面浏览器启动和打包资源验证接入已有 Electron 检查入口，操作文档描述配置、覆盖、授权和失败恢复。

**Patterns to follow:** `scripts/verify-codex-app-server.ts`、`scripts/verify-opencode-adapter.ts` 与既有 Electron 打包契约；服务器测试首先导入 test-env，存储采用隔离实例。

**Test scenarios:**

1. Covers AE1–AE12. 完成三后端乘以四类连接／认证的矩阵，并逐项验证工具列表和真实调用结果。
2. Covers AE13–AE15. 在三个后端的长调用中修改、禁用和删除服务，记录旧调用结果、新调用行为及每个会话应用回执。
3. Covers AE16. 故障上游、无效 Token、续期失败和不可达服务不破坏其余配置管理，并提供脱敏诊断。
4. 在 sandbox／打包 sidecar 中验证 loopback、stdio 子进程和系统浏览器授权回调；不把不可用 binary 记为跳过后的绿色结果。
5. 重新启动与迁移后现有内置浏览器、定时任务、插件和机器人路径无回归，工作区覆盖账号不向全局或其他工作区泄漏。

**Verification:** 下方 Verification Contract 全部适用项目有实际结果和失败证据，文档足以指导用户配置和处理授权问题。

---

## Verification Contract

本节是实施时的验证要求，本次规划未运行项目测试、构建或真实后端探测。

| Gate | 范围与执行入口 | 通过证据 |
| --- | --- | --- |
| 类型和 lint | 现有 `npm run typecheck`、`npm run lint`；U1–U7。 | 共享 DTO、后端控制接口和中英文状态无类型／lint 错误。 |
| 服务端回归 | 现有 `npm run test:server`，纳入各 U-ID 声明的新测试；U1–U6。 | resolver、隔离、迁移、OAuth 和调用切换均有断言，旧功能无回归。 |
| 客户端状态与交互 | 现有 `npm run test:client`，纳入 U7 测试；浏览器项目按仓库 Vitest 配置登记 U8 用例。 | 范围切换、凭据保留、错误恢复及应用回执展示正确。 |
| 真实后端协议 | U5／U8 新增 `verify-managed-mcp-backends` 验证入口，在锁定三后端上执行。 | AE12–AE15 的工具清单、调用版本与完成顺序证据，缺后端不算全通过。 |
| 桌面与打包 | 现有 `npm run test:electron`、`npm run test:electron:build`、`npm run build:sidecar`，以及 U8 的授权／loopback 验证。 | 打包后仍能启动本地服务和浏览器授权，生产加载的模块包含新入口。 |
| 既有 MCP 回归 | 现有 `npm run test:browser-acceptance:deterministic` 及相关插件、定时任务服务测试。 | 系统 MCP 未被清单替换误删，机器人未获得新的全局授权。 |
| 凭据出口 | U2／U4／U5／U8 测试使用特征明显的秘密，检查 API、UI 状态、诊断与后端历史。 | 原始凭据没有越过 KTD2、KTD5 的边界；OAuth code 和本机 capability 不在日志中。 |

所有服务器测试首先导入 `src/server/test-utils/test-env.ts`，数据库使用 `createIsolatedStore` 或临时路径；禁止触及真实用户配置、数据库、授权账号和常用客户端全局配置。
已派发业务调用失败不能通过自动重放使验收“变绿”；需要分别记录连接恢复和业务结果。

---

## Definition of Done

- R1–R23 均有对应 U-ID 和行为证据，AE1–AE16 全部通过。
- U1–U8 分别达到其 Verification，真实后端矩阵与桌面／打包路径没有被纯 mock 或跳过替代。
- 产品规则保持不变，保存与应用结果可分别核对，新增管理路径不存在绕过 KTD5 的上游原始凭据透传。
- 配置迁移可重复执行且失败可恢复，旧设置保存不丢新配置，内置和机器人范围符合 Scope Boundaries。
- 新页面与操作文档可指导添加、覆盖、禁用、授权、测试连接和恢复应用失败。
- 清除尝试过但弃用的适配器、临时调试日志和实验入口，不保留未接入的替代实现。

---

## Appendix

### Research and References

- `node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts`：锁定 SDK 的 `setMcpServers`、reconnect 和插件发现所有权；影响 KTD5、KTD8 与 U5。
- `src/server/generated/codex-protocol/ClientRequest.ts`、`src/server/generated/codex-protocol/v2/ListMcpServerStatusParams.ts`：本地协议有 reload 和 thread-scoped 分页状态；影响 U5，不手改生成文件。
- `node_modules/@opencode-ai/sdk/dist/v2/gen/sdk.gen.d.ts`：本地 add、connect、disconnect 与状态接口；影响 U5。
- `node_modules/@modelcontextprotocol/sdk/dist/esm/client/auth.d.ts`：OAuthClientProvider 持有与注册／回调接口；影响 KTD4。
- [Claude SDK MCP](https://code.claude.com/docs/en/agent-sdk/mcp)：对照 MCP 配置和运行期控制边界，最终以锁定 SDK 类型为准。
- [Codex MCP](https://developers.openai.com/codex/mcp/)：环境变量请求头引用支持 KTD5 的原始凭据隔离。
- [Codex App Server](https://developers.openai.com/codex/app-server/)：MCP reload 和状态协议支持 U5 的刷新调查，普通 RPC 回应不替代真实应用验证。
- [OpenCode Server](https://opencode.ai/docs/server/) 与 [OpenCode MCP](https://opencode.ai/docs/mcp-servers/)：动态注册和服务状态接口支持 U5；宿主管理授权时关闭后端重复授权。
- `docs/solutions/conventions/use-isolated-test-database-for-comate.md`：约束全部存储与服务端验收，不得使用用户数据库。
- `docs/solutions/integration-issues/sdk-sandbox-loopback-requires-proxy-egress.md`：U8 需要证明沙箱访问本机服务，不把开发态成功推广到所有进程。
- `docs/solutions/integration-issues/sse-stream-resume-on-reconnect-2026-05-18.md`：U6 的状态恢复沿用当前消息幂等和快照规则。
- `docs/solutions/conventions/merge-shared-localstorage-writes-across-electron-windows.md`：KTD7 将配置权威放在服务端，避免多窗口快照互相覆盖。
