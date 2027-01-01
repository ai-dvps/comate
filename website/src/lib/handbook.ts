export const sections = [
  { zh: '快速上手', en: 'Getting started' },
  { zh: '工作区工具', en: 'Workspace tools' },
  { zh: '扩展能力', en: 'Extensions' },
  { zh: '任务与自动化', en: 'Tasks & automation' },
  { zh: '机器人 Bot', en: 'Bots' },
  { zh: '统计', en: 'Insights' },
] as const;

export const steps = [
  { id: 'install', icon: 'download', zh: '下载与安装', en: 'Download & install', image: '' },
  { id: 'provider-setup', icon: 'settings', zh: '配置 Provider', en: 'Set up a Provider', image: 'providers' },
  { id: 'workspace', icon: 'folder', zh: '配置工作区', en: 'Set up a workspace', image: 'prefs' },
  { id: 'chat', icon: 'messages', zh: '开始对话', en: 'Start a chat', image: 'new' },
  { id: 'run', icon: 'rocket', zh: '运行第一个任务', en: 'Run a task', image: '' },
  { id: 'permissions', icon: 'shield-check', zh: '回答与审批', en: 'Questions & approvals', image: '' },
  { id: 'review', icon: 'file-text', zh: '检查结果', en: 'Review results', image: '' },
] as const;

export const topics = [
  { id: 'files', section: 1, icon: 'folder', image: 'file' },
  { id: 'browser', section: 1, icon: 'world', image: 'tools' },
  { id: 'git', section: 1, icon: 'git-branch', image: 'graph' },
  { id: 'mcp', section: 2, icon: 'plug', image: 'mcp' },
  { id: 'skills', section: 2, icon: 'puzzle', image: 'skills' },
  { id: 'tasks', section: 3, icon: 'list-check', image: 'todos' },
  { id: 'schedule', section: 3, icon: 'calendar-time', image: 'once' },
  { id: 'bot-setup', section: 4, icon: 'robot', image: '' },
  { id: 'bot-wecom', section: 4, icon: 'plug', image: '' },
  { id: 'wecom-tools', section: 4, icon: 'messages', image: '' },
  { id: 'bot-feishu', section: 4, icon: 'plug', image: '' },
  { id: 'bot-members', section: 4, icon: 'robot', image: '' },
  { id: 'bot-permissions', section: 4, icon: 'shield-check', image: '' },
  { id: 'bot-persona', section: 4, icon: 'messages', image: '' },
  { id: 'bot-chat', section: 4, icon: 'messages', image: '' },
  { id: 'bot-send', section: 4, icon: 'send', image: '' },
  { id: 'analytics', section: 5, icon: 'chart-histogram', image: 'analytics' },
] as const;
