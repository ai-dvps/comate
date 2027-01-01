# Comate

Comate is a general-purpose Agent task workspace for research, analysis, writing, operations, project management, and development.

It brings your Agents, project context, files, browser work, and approvals into one desktop workspace. You can give Comate an outcome, follow the work as it happens, and stay in control when an Agent needs permission to act.

![A Comate Session showing synthetic finance findings for revenue, operating cost, and regional variance, plus the internal report publishing step.](website/public/images/product/finance-report.webp)

## Why Comate

Agent work rarely stops at a chat response. Useful outcomes depend on the right local context, access to other tools, and clear decisions about what an Agent may do. Comate keeps that work together so you can move from a request to a reviewable result without hiding the steps in between.

## From request to finance report

Imagine asking Comate to consolidate monthly revenue and costs, investigate a regional variance, and publish a finance brief. The request becomes a visible task: an Agent works across approved data and Skills, reports its progress, and pauses when restricted information or an external action needs your approval. You review the decision in context, then receive the completed analysis and a published internal report.

The finance data above is synthetic, but the interface is the current Comate desktop experience. The same flow applies to research, operating reviews, writing, project coordination, and development: start with a goal, let an Agent assemble the work, and keep consequential actions visible.

## What you can accomplish

- **Bring the right Agent to each task.** Set Claude Code or OpenCode as your default. You can also choose DeepSeek Harness for an individual desktop chat when the runtime is installed.
- **Work with real project context.** Organize tasks in folder-backed Workspaces, give Agents access to the relevant local files, and keep conversations tied to the work they support.
- **Complete multi-step work in one place.** Follow multi-Agent activity, use browser-assisted tasks, and review files and results without losing the thread of the request.
- **Extend the workflow.** Use the built-in skill-manager to find, install, remove and update Skills through conversation across Claude Code and OpenCode. Apply Skills and MCP servers to repeatable work, and schedule automations when a task should run later or recur.
- **Bring a bot into your team’s chat.** In Settings → Bots, choose [WeCom](https://ai-dvps.github.io/comate/en/usage/bot-wecom/) or [Feishu](https://ai-dvps.github.io/comate/en/usage/bot-feishu/), select a workspace and scan the QR code with that app. Comate connects the bot automatically. Each teammate has separate sessions. You can still edit an existing bot’s credentials under Channels.

## One team bot, different roles and personas

Give each teammate a separate conversation with the same WeCom or Feishu bot. In **Settings → Bots**, open **Members** to assign roles, **Roles** to review tools and Skills, and **Persona** to tailor the bot’s replies.

Three teammates ask Development Assistant, “Can we ship the new sign-in page on Friday?” Their shared `release.md` says a rollback drill is still pending.

| Member | Access in this example | What the persona asks for |
| --- | --- | --- |
| Lin · Owner | Switch the bot’s active workspace | A recommendation and the evidence needed to make a decision |
| Zhou · Admin | Update shared files in the current workspace | A checklist that distinguishes pending tests from verified results |
| Chen · Normal | Read shared notes and save work in a personal folder | Two sentences on timing and who will follow up |

![Comate’s Persona editor with the release lead’s instructions in the Owner tab and Append selected](website/src/assets/bots/en-persona-owner.webp)

This example uses Claude Code’s default bot sandbox and fictional team data. For Chen’s role, set **Roles → Normal → Network** to **Deny**, then set **WebFetch** to **Ask**. Chen can request a specific URL while web search stays blocked. A role-specific persona takes precedence over the bot’s default persona and never grants access.

[Assign members](https://ai-dvps.github.io/comate/en/usage/bot-members/) · [Configure tools and the sandbox](https://ai-dvps.github.io/comate/en/usage/bot-permissions/) · [Copy the three personas](https://ai-dvps.github.io/comate/en/usage/bot-persona/)

## Installation

Download the latest release for your platform:

- **macOS** — `.dmg` and `.zip` packages for Apple silicon and Intel Macs
- **Windows** — 64-bit `.exe` installer (NSIS) and a portable `.zip`; extract the entire ZIP and run `Comate.exe`
- **Linux** — x64 `.AppImage` and `.deb` packages

Installers are published on [GitHub Releases](https://github.com/ai-dvps/comate/releases), with a [Gitee mirror](https://gitee.com/ai-dvps/comate/releases) available for faster downloads in China. See the notes for each release for current system compatibility, architecture coverage, signing status, and upgrade guidance.

The Windows ZIP needs no installation. Keep all extracted files together. App data remains in `%APPDATA%\com.comate.app`, shared with the installed version. To keep using the ZIP version, quit Comate and extract a newer ZIP into a new folder; the in-app Windows updater uses the NSIS installer.

### Agent setup

You can create a Workspace and draft a chat before configuring a model service. Running an Agent requires a configured Provider or model credentials. Comate does not include free inference.

Claude Code and OpenCode use the Provider you select or your default Provider. DeepSeek Harness can use a compatible Provider or its official service with `DEEPSEEK_API_KEY`.

## Start your first chat

1. Open **New Chat**.
2. Choose an existing Workspace or create one from a local folder.
3. Choose an Agent and, when needed, a compatible Provider.
4. Describe the outcome you want and send your first prompt.
5. Follow the Agent's progress and review visible approvals before controlled actions proceed.

## Trust and control

Comate keeps task context organized by Workspace and makes Agent activity, requested permissions, and results visible in the desktop app. Account credentials and backend transcripts stay under the ownership rules of the selected Agent or Provider; enterprise integrations add their own scoped access and audit boundaries.

Comate is an Electron desktop application. It supports light and dark themes, English and Simplified Chinese, and update delivery through the release channels supported by each package type.

## System requirements

- **macOS** — choose the package for your Apple silicon or Intel Mac
- **Windows** — a supported 64-bit Windows system
- **Linux** — an x64 desktop compatible with the current AppImage or Debian package

Refer to the [latest release notes](https://github.com/ai-dvps/comate/releases) for current operating-system requirements and package-specific update guidance.

## Contributing

See the [development guide](development.md) for local setup, architecture, tests, and contribution guidelines.

## License

[Apache License 2.0](LICENSE)
