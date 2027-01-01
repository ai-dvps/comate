import type {
  ProviderConfigurationV1,
  ProviderPresetProvenance,
} from '../models/provider.js';

export type ProviderVendorId = 'kimi' | 'bigmodel' | 'custom';

export interface ProviderPresetDefinition {
  id: ProviderVendorId;
  version: number;
  name: string;
  vendorId: ProviderVendorId;
  configuration: ProviderConfigurationV1;
}

const KIMI_MODEL = 'kimi-k2.5';
const BIGMODEL_MODEL = 'glm-5.3';

const PRESETS: readonly ProviderPresetDefinition[] = [
  {
    id: 'kimi',
    version: 3,
    name: 'Kimi For Coding',
    vendorId: 'kimi',
    configuration: {
      schemaVersion: 1,
      endpoints: {
        anthropic: { enabled: true, baseUrl: 'https://api.kimi.com/coding' },
        openai: {
          enabled: true,
          baseUrl: 'https://api.kimi.com/coding/v1',
          format: 'openai-chat-completions',
        },
      },
      models: { claudeCode: KIMI_MODEL, openCode: KIMI_MODEL, deepseek: 'kimi-for-coding' },
      deepseek: { protocol: 'anthropic' },
      openCode: { protocol: 'openai' },
      claude: {},
      preset: { id: 'kimi', version: 3 },
    },
  },
  {
    id: 'bigmodel',
    version: 3,
    name: 'BigModel Coding Plan',
    vendorId: 'bigmodel',
    configuration: {
      schemaVersion: 1,
      endpoints: {
        anthropic: { enabled: true, baseUrl: 'https://open.bigmodel.cn/api/anthropic' },
        openai: {
          enabled: true,
          baseUrl: 'https://open.bigmodel.cn/api/v1',
          format: 'openai-responses',
        },
      },
      models: { claudeCode: BIGMODEL_MODEL, openCode: BIGMODEL_MODEL, deepseek: BIGMODEL_MODEL },
      deepseek: { protocol: 'anthropic' },
      openCode: {
        protocol: 'anthropic',
        modelProfiles: {
          [BIGMODEL_MODEL]: {
            contextWindow: 1_048_576,
            reasoning: true,
            toolCall: true,
            inputModalities: ['text'],
            outputModalities: ['text'],
          },
        },
      },
      claude: {},
      preset: { id: 'bigmodel', version: 3 },
    },
  },
  {
    id: 'custom',
    version: 1,
    name: 'Custom',
    vendorId: 'custom',
    configuration: {
      schemaVersion: 1,
      endpoints: {
        anthropic: { enabled: false, baseUrl: '' },
        openai: { enabled: false, baseUrl: '', format: 'openai-responses' },
      },
      models: {},
      openCode: { protocol: 'anthropic' },
      claude: {},
      preset: { id: 'custom', version: 1 },
    },
  },
];

export function listProviderPresets(): ProviderPresetDefinition[] {
  return PRESETS.map((preset) => structuredClone(preset));
}

export function getProviderPreset(id: string): ProviderPresetDefinition | undefined {
  const preset = PRESETS.find((entry) => entry.id === id);
  return preset ? structuredClone(preset) : undefined;
}

/** Returns ordinary, editable values. Only the diagnostic provenance remains linked. */
export function applyProviderPreset(id: string): ProviderConfigurationV1 | undefined {
  return getProviderPreset(id)?.configuration;
}

export function providerVendorFromProvenance(
  provenance?: ProviderPresetProvenance,
): ProviderVendorId | undefined {
  return provenance?.id === 'kimi' || provenance?.id === 'bigmodel' || provenance?.id === 'custom'
    ? provenance.id
    : undefined;
}
