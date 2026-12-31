export const WECOM_MCP_KEY = 'comate-wecom';
export const WECOM_MCP_AUTH_ENV = 'COMATE_WECOM_MCP_AUTH';
export const WECOM_MCP_PREFIX = `mcp__${WECOM_MCP_KEY}__`;

// Allow the 30-minute approval card to settle and leave time for CLI work.
export const WECOM_TOOL_TIMEOUT_MS = 35 * 60 * 1000;

// OpenCode and Codex do not consistently expose MCP tool annotations.
export function isWecomReadTool(tool: string): boolean {
  return ['current_user', 'discover', 'query'].includes(tool);
}
