export const repositoryUrl = 'https://github.com/ai-dvps/comate'

// Only prefill fields that any contributor can edit on a public issue.
function issueUrl(title: string, body: string) {
  const params = new URLSearchParams({ title: `[${title}] `, body })
  return `${repositoryUrl}/issues/new?${params}`
}

export function feedbackLinks(locale: 'zh' | 'en', version?: string | null) {
  const zh = locale === 'zh'
  const notice = zh
    ? '<!-- 反馈会公开显示。请先移除日志和截图里的密钥、个人信息和私有项目内容。 -->'
    : '<!-- This issue will be public. Remove secrets, personal information and private project data from logs and screenshots. -->'
  const environment = zh
    ? `- Comate 版本：${version ?? ''}\n- 操作系统及版本：`
    : `- Comate version: ${version ?? ''}\n- Operating system and version: `
  const bug = zh
    ? ['## 遇到的问题', '## 复现步骤\n1. ', '## 预期结果', '## 实际结果', '## 使用环境', environment]
    : ['## What went wrong?', '## Steps to reproduce\n1. ', '## Expected result', '## Actual result', '## Environment', environment]
  const feature = zh
    ? ['## 使用场景', '## 目前遇到的困难', '## 希望增加的功能']
    : ['## Use case', '## Current limitation', '## Proposed feature']

  return {
    bug: issueUrl(zh ? '问题反馈' : 'Bug', [notice, ...bug].join('\n\n')),
    feature: issueUrl(zh ? '功能建议' : 'Feature', [notice, ...feature].join('\n\n')),
  }
}
