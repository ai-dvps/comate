---
name: send-wecom-msg
description: Send a WeCom message to the current user or a named recipient through Comate. 用于企微主动通知和代发消息。
---

Use the built-in `comate-wecom` MCP server. For a normal conversation reply, answer in chat once. Only use `send` when the user requests a separate message or notification.

1. Confirm the recipient and the exact message with the user before delivery. If they asked for a draft, stop after the preview. Keep Markdown concise.
2. For the current user omit `toUser`. Use `current_user` if their ID is needed. For someone else use a verified plaintext WeCom user ID. Never guess an ID or use a display name.
3. Call `send` with `{"message":"…","toUser":"…"}`. Identity comes from this session. Never ask for credentials or a session token.
4. Report `sent: true` as sent. Report `method: "queued"` as queued, with the entry ID. Never send a duplicate on timeout or describe a queued message as delivered. For an unknown recipient or missing session, ask them to contact this same bot first.

If the tool is missing, check that this is a connected WeCom bot session. Do not use shell commands or alternative message APIs.
