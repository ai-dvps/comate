import type { Provider, ProviderEndpoint, ProviderOpenAiEndpoint, ProviderOpenCodeModelProfile } from '../models/provider.js';
import type { BackendId } from './agent-backends.js';
import { providerVendorFromProvenance, type ProviderVendorId } from './provider-presets.js';

export type ProviderRouteMode =
  | 'direct-anthropic'
  | 'direct-openai-chat'
  | 'direct-openai-responses';

export type ProviderUnavailableReason =
  | 'configuration-missing'
  | 'endpoint-missing'
  | 'endpoint-disabled'
  | 'endpoint-invalid'
  | 'model-missing'
  | 'credential-missing'
  | 'protocol-unsupported';

export interface ResolvedProviderBase {
  providerId: string;
  agent: BackendId;
  model: string;
  credential: string;
  baseUrl: string;
  vendorId?: ProviderVendorId;
  openCodeModelProfile?: ProviderOpenCodeModelProfile;
}

export type EffectiveProviderConfiguration =
  | (ResolvedProviderBase & { available: true; mode: ProviderRouteMode })
  | {
      available: false;
      providerId: string;
      agent: BackendId;
      mode: 'unavailable';
      reason: ProviderUnavailableReason;
      model?: string;
      vendorId?: ProviderVendorId;
    };

export type PublicProviderAvailability = Omit<EffectiveProviderConfiguration,
  'credential' | 'baseUrl' | 'openCodeModelProfile'>;

type ResolutionSelection = {
  endpoint?: ProviderEndpoint | ProviderOpenAiEndpoint;
  model?: string;
  mode?: ProviderRouteMode;
  unsupported?: boolean;
};

function deepSeekProviderProtocol(config: NonNullable<Provider['configuration']>): 'anthropic' | 'openai' {
  return config.deepseek?.protocol ?? (config.endpoints.openai?.enabled && !config.endpoints.anthropic?.enabled ? 'openai' : 'anthropic');
}

function selectionFor(provider: Provider, agent: BackendId): ResolutionSelection {
  const config = provider.configuration;
  if (!config) return {};
  if (agent === 'claude') {
    return { endpoint: config.endpoints.anthropic, model: config.models.claudeCode, mode: 'direct-anthropic' };
  }
  if (agent === 'deepseek') {
    const model = config.models.deepseek;
    if (deepSeekProviderProtocol(config) === 'anthropic') {
      return { endpoint: config.endpoints.anthropic, model, mode: 'direct-anthropic' };
    }
    const endpoint = config.endpoints.openai;
    return { endpoint, model, mode: endpoint?.format === 'openai-chat-completions' ? 'direct-openai-chat' : 'direct-openai-responses' };
  }
  if (config.openCode.protocol === 'anthropic') {
    return { endpoint: config.endpoints.anthropic, model: config.models.openCode, mode: 'direct-anthropic' };
  }
  const endpoint = config.endpoints.openai;
  return {
    endpoint,
    model: config.models.openCode,
    mode: endpoint?.format === 'openai-chat-completions' ? 'direct-openai-chat' : 'direct-openai-responses',
    // OpenCode 1.18.23's custom OpenAI-compatible provider is proven against
    // Chat Completions.  Its Responses transport has not been characterized,
    // so fail closed instead of advertising a mode the adapter cannot select.
    unsupported: endpoint?.format === 'openai-responses',
  };
}

export function resolveProviderForAgent(provider: Provider, agent: BackendId): EffectiveProviderConfiguration {
  const config = provider.configuration;
  const vendorId = providerVendorFromProvenance(config?.preset);
  const unavailable = (reason: ProviderUnavailableReason, model?: string): EffectiveProviderConfiguration => ({
    available: false,
    providerId: provider.id,
    agent,
    mode: 'unavailable',
    reason,
    ...(model ? { model } : {}),
    ...(vendorId ? { vendorId } : {}),
  });
  if (!config) return unavailable('configuration-missing');
  const selected = selectionFor(provider, agent);
  if (selected.unsupported) return unavailable('protocol-unsupported', selected.model);
  if (!selected.endpoint) return unavailable('endpoint-missing', selected.model);
  if (!selected.endpoint.enabled) return unavailable('endpoint-disabled', selected.model);
  try {
    const url = new URL(selected.endpoint.baseUrl);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || Boolean(url.username || url.password || url.hash)
        || !url.hostname || url.port === '0' || selected.endpoint.baseUrl.trim() === '') {
      return unavailable('endpoint-invalid', selected.model);
    }
  } catch {
    return unavailable('endpoint-invalid', selected.model);
  }
  if (!selected.model?.trim()) return unavailable('model-missing');
  if (!provider.authToken.trim()) return unavailable('credential-missing', selected.model);
  if (!selected.mode) return unavailable('protocol-unsupported', selected.model);
  const openCodeModelProfile = agent === 'opencode' ? config.openCode.modelProfiles?.[selected.model] : undefined;
  return {
    available: true,
    providerId: provider.id,
    agent,
    mode: selected.mode,
    model: selected.model,
    credential: provider.authToken,
    baseUrl: selected.endpoint.baseUrl,
    ...(vendorId ? { vendorId } : {}),
    ...(openCodeModelProfile ? { openCodeModelProfile: structuredClone(openCodeModelProfile) } : {}),
  };
}

export function providerAvailability(provider: Provider): Record<BackendId, PublicProviderAvailability> {
  return {
    claude: redactResolvedProvider(resolveProviderForAgent(provider, 'claude')),
    opencode: redactResolvedProvider(resolveProviderForAgent(provider, 'opencode')),
    deepseek: redactResolvedProvider(resolveProviderForAgent(provider, 'deepseek')),
  };
}

export function redactResolvedProvider(resolved: EffectiveProviderConfiguration): PublicProviderAvailability {
  if (!resolved.available) return { ...resolved };
  return {
    available: true,
    providerId: resolved.providerId,
    agent: resolved.agent,
    mode: resolved.mode,
    model: resolved.model,
    ...(resolved.vendorId ? { vendorId: resolved.vendorId } : {}),
  };
}

export function providerModelsUrl(
  resolved: Extract<EffectiveProviderConfiguration, { available: true }>,
): string {
  const url = new URL(resolved.baseUrl);
  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.at(-1) !== 'models') {
    if (resolved.mode === 'direct-anthropic' && segments.at(-1) !== 'v1') segments.push('v1');
    segments.push('models');
  }
  url.pathname = '/' + segments.join('/');
  url.search = '';
  url.hash = '';
  return url.toString();
}
