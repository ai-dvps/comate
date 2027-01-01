import { randomUUID } from 'node:crypto';
import type { WecomCliService } from '@comate/api-contracts';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { store } from '../storage/sqlite-store.js';
import { botService } from './bot-service.js';
import { validateUserDirName } from './bot-access-policy.js';
import { createPathPolicyContext, verifyBotFileToolAccess } from './bot-path-policy.js';
import { isOwnerOrAdmin } from './bot-policy.js';
import { createStatelessMcpHttpRouter, isLoopbackRequest } from './mcp-http-router.js';
import { sessionCapabilityService, type ResolvedAudienceToken } from './session-capability-service.js';
import { wecomBotService } from './wecom-bot-service.js';
import { exportSmartsheetWorkbook, withSmartsheetAttachments } from './wecom-doc-service.js';
import { isWecomReadTool, WECOM_MCP_KEY } from './wecom-mcp-config.js';
import { wecomOfficialCli } from './wecom-official-cli.js';
import { validateSendFilePath } from './wecom-send-file-policy.js';

type Params = Record<string, unknown>;
type Authorize = (sessionId: string, tool: string, input: Params, signal: AbortSignal) => Promise<void>;

function binding(auth: ResolvedAudienceToken) {
  if (!auth.botId || !sessionCapabilityService.isAudienceCapabilityCurrent(auth.capabilityId, 'wecom-mcp', auth)) return null;
  const session = store.getLocalSession(auth.sessionId);
  const owner = store.getWecomSessionOwner(auth.sessionId);
  if (session?.workspaceId !== auth.workspaceId || session.botId !== auth.botId || owner?.botId !== auth.botId) return null;
  const config = botService.getChannelSettings(auth.botId).wecom;
  const userId = owner.plaintextUserId ?? owner.channelUserId;
  if (!config?.enabled || !validateUserDirName(userId).ok) return null;
  return { owner, userId, config, role: botService.getMemberRole(auth.botId, 'wecom', userId) };
}

async function resolveSession(auth: ResolvedAudienceToken) {
  const workspace = await store.get(auth.workspaceId);
  const bound = binding(auth);
  if (!workspace || !bound) return null;
  const { owner, userId, role, config } = bound;
  const privileged = isOwnerOrAdmin(role);
  const paths = createPathPolicyContext(workspace, userId, [], privileged,
    ['.credentials.json', ...(workspace.settings.sensitiveFileDenylist ?? [])]);
  function checkCurrent(method?: string) {
    const current = binding(auth);
    if (!current || current.owner.id !== owner.id || current.userId !== userId || current.role !== role ||
        current.config.botId !== config.botId || current.config.botSecret !== config.botSecret) {
      throw new Error('企微会话或权限已变更，请重新发起操作');
    }
    if (method && current.config.disabledServices?.includes(method.split('.')[0] as WecomCliService)) {
      throw new Error('此机器人已在 Comate 中禁用该企微能力。');
    }
    return current.config.disabledServices;
  }

  function resolveFile(file: string) {
    const result = validateSendFilePath(paths.workspaceFolder, userId, file, privileged);
    // The host reads the file outside the agent sandbox. Apply credential
    // and denylist checks to files leaving Comate.
    if (!result.allowed || paths.denyMatchers.some(match => match(result.relativePath)) ||
        !verifyBotFileToolAccess(paths, 'Read', { file_path: result.absolutePath }, privileged).allowed) {
      throw new Error('文件不存在或无权访问');
    }
    return result.absolutePath;
  }

  function recipient(toUser?: string) {
    if (!toUser || toUser === userId || toUser === owner.channelUserId) return owner;
    const user = store.getBotUserByChannelPlaintext(owner.botId, owner.channelId, toUser);
    if (!user) throw new Error('recipient_not_resolved: 收件人尚未与本机器人建立企微用户映射');
    return user;
  }

  async function send(message: string, toUser?: string) {
    const user = recipient(toUser);
    if (user.id === owner.id) {
      await wecomBotService.sendDirectMessage(auth.workspaceId, owner.channelUserId, message, owner.botId);
      return { method: 'direct', sent: true };
    }
    const active = store.getActiveUserSession(user.id);
    if (!active || store.getWecomSessionOwner(active)?.id !== user.id || !user.plaintextUserId) {
      throw new Error('recipient_no_session: 收件人在当前机器人下没有可用会话');
    }
    const entry = store.enqueueProactiveMessage(auth.workspaceId, {
      senderSessionId: auth.sessionId, recipientEncryptedUserId: user.channelUserId,
      recipientPlaintextUserId: user.plaintextUserId, messageContent: message,
    });
    return { method: 'queued', sent: false, entryId: entry.id };
  }

  async function sendFile(filePath: string, toUser?: string) {
    const user = recipient(toUser);
    const file = resolveFile(filePath);
    await wecomBotService.sendFile(auth.workspaceId, user.plaintextUserId ?? user.channelUserId, file, privileged, user);
    return { sent: true };
  }

  function caller(signal: AbortSignal) {
    return (method: string, params: Params) => {
      if (!config.botId || !config.botSecret) throw new Error('请先在 Comate 中配置企微机器人');
      checkCurrent(method);
      return wecomOfficialCli.invoke({
        botId: config.botId, botSecret: config.botSecret, checkCurrent: () => checkCurrent(method), resolveFile, signal,
      }, method, params);
    };
  }

  async function exportExcel(docid: string, signal: AbortSignal) {
    const file = path.join(paths.userDir, `smartsheet-${randomUUID()}.xlsx`);
    const check = () => {
      if (!verifyBotFileToolAccess(paths, 'Write', { file_path: file }, false).allowed) throw new Error('无权写入导出目录');
    };
    check();
    const data = await exportSmartsheetWorkbook(caller(signal), docid);
    checkCurrent('smartsheet');
    check();
    await mkdir(paths.userDir, { recursive: true });
    checkCurrent('smartsheet');
    check();
    await writeFile(file, data, { mode: 0o600, flag: 'wx', signal });
    return { filePath: path.relative(paths.workspaceFolder, file), bytes: data.length };
  }

  return { checkCurrent, userId, send, sendFile, caller, exportExcel };
}

type Session = NonNullable<Awaited<ReturnType<typeof resolveSession>>>;
const required = z.string().trim().min(1);

export function createWecomMcpRouter(authorize: Authorize) {
  return createStatelessMcpHttpRouter<Session, ResolvedAudienceToken>({
    name: WECOM_MCP_KEY, version: '1.0.0', logTag: WECOM_MCP_KEY,
    instructions: '企微身份由当前会话绑定。发消息或文件用 send / send_file。通用能力先用 discover 查询方法和参数，再按提示调用 query 或 execute。无需安装 CLI 或提供密钥。',
    authorizeRequest(req, sessionId) {
      if (!isLoopbackRequest(req)) return { ok: false, status: 403 };
      const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
      const context = token && sessionCapabilityService.resolveForAudience(token, 'wecom-mcp', { sessionId });
      return context ? { ok: true, context } : { ok: false, status: 401 };
    },
    depsFor: async (_, auth) => auth ? resolveSession(auth) : null,
    registerTools(server, id, session) {
      function tool<T extends z.ZodRawShape>(name: string, description: string, inputSchema: T,
        handler: (input: z.infer<z.ZodObject<T>>, signal: AbortSignal) => Promise<unknown>) {
        server.registerTool(name, { description, inputSchema: inputSchema as z.ZodRawShape, annotations: { readOnlyHint: isWecomReadTool(name) } },
          async (input, { signal }) => {
            try {
              const args = input as z.infer<z.ZodObject<T>>;
              if (name === 'query' || name === 'execute') {
                session.checkCurrent(String(input.method));
                await wecomOfficialCli.validate(String(input.method), name);
              }
              if (name === 'export_excel') session.checkCurrent('smartsheet');
              await authorize(id, name, args, signal);
              signal.throwIfAborted();
              session.checkCurrent();
              const result = await handler(args, signal);
              return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
            } catch (err) {
              return { isError: true, content: [{ type: 'text' as const, text: err instanceof Error ? err.message : '企微操作失败' }] };
            }
          });
      }
      tool('current_user', '获取本会话的企微用户 ID。', {}, async () => ({ userId: session.userId }));
      tool('send', '发送 Markdown 消息，默认发给当前用户。跨用户只入队，不能宣称已送达。', {
        message: required, toUser: required.optional(),
      }, ({ message, toUser }) => session.send(message, toUser));
      tool('send_file', '发送工作区文件，默认发给当前用户。', {
        filePath: required, toUser: required.optional(),
      }, ({ filePath, toUser }) => session.sendFile(filePath, toUser));
      tool('export_excel', '将企微智能表格全部子表导出到本人工作目录，返回新建的 xlsx 文件路径。', {
        docid: required,
      }, ({ docid }, signal) => session.exportExcel(docid, signal));
      tool('discover', '不传 name 列出企微服务。传服务名如 doc 列出方法，传方法如 doc.contents.get 查看参数，传 definition 展开嵌套的 $ref。', {
        name: required.optional(), definition: required.optional(),
      }, ({ name, definition }) => wecomOfficialCli.discover(name, definition, session.checkCurrent(name)));
      for (const name of ['query', 'execute'] as const) {
        tool(name, (name === 'query' ? '只读查询' : '执行写入') + '企微官方方法。method 和 params 见 discover，参数名用 snake_case。', {
          method: required, params: z.record(z.string(), z.unknown()),
        }, async ({ method, params }, signal) => {
          const invoke = session.caller(signal);
          const upload = method === 'smartsheet.records.add' || method === 'smartsheet.records.update';
          return invoke(method, upload ? await withSmartsheetAttachments(invoke, params) : params);
        });
      }
    },
  });
}
