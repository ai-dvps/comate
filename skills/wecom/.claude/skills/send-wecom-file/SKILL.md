---
name: send-wecom-file
description: Send a workspace file or attachment through Comate's built-in WeCom MCP. 用于通过企业微信发送文件。
---

Use `send_file` on `comate-wecom`. Confirm the exact recipient, file, and sharing scope before sending. Do not send on preview requests.

- Pass `{"filePath":"reports/weekly.pdf"}` for the current user. Omit the recipient to use the bound session identity. Add `toUser` only for a verified WeCom user ID.
- Use a workspace-relative path. For an exported workbook pass the exact `filePath` returned by `export_excel`. Never read another user's private directory or bypass a denied file check.
- Only report success after `sent: true`. Explain missing files, disconnected bots, and access denials. Avoid automatic retries after an uncertain result.
