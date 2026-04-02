import type { AIProvider, ModelInfo } from "./base";
import { AnthropicProvider } from "./anthropic";
import { OpenAIProvider } from "./openai";
import { GeminiProvider } from "./gemini";
import { DeepSeekProvider } from "./deepseek";
import { KimiProvider } from "./kimi";
import { MistralProvider } from "./mistral";
import { DashScopeProvider } from "./dashscope";

export const PROVIDER_CONFIGS = {
  anthropic: {
    name: "Anthropic",
    description: "Claude models — Opus, Sonnet, Haiku",
    factory: (key: string) => new AnthropicProvider(key),
  },
  openai: {
    name: "OpenAI",
    description: "GPT-5.4, GPT-4o, o1, o3 models",
    factory: (key: string) => new OpenAIProvider(key),
  },
  gemini: {
    name: "Google Gemini",
    description: "Gemini Pro, Flash models",
    factory: (key: string) => new GeminiProvider(key),
  },
  deepseek: {
    name: "DeepSeek",
    description: "DeepSeek V3, R1 reasoning model",
    factory: (key: string) => new DeepSeekProvider(key),
  },
  kimi: {
    name: "Moonshot Kimi",
    description: "Kimi models with large context windows",
    factory: (key: string) => new KimiProvider(key),
  },
  mistral: {
    name: "Mistral AI",
    description: "Mistral Large, Codestral models",
    factory: (key: string) => new MistralProvider(key),
  },
  dashscope: {
    name: "Alibaba DashScope",
    description: "Qwen, GLM, Kimi K2.5, MiniMax via Coding Plan",
    factory: (key: string) => new DashScopeProvider(key),
  },
} as const;

export type ProviderId = keyof typeof PROVIDER_CONFIGS;

const providerCache = new Map<string, AIProvider>();

export function getProvider(providerId: ProviderId, apiKey: string): AIProvider {
  const cacheKey = `${providerId}:${apiKey.slice(0, 8)}`;
  const cached = providerCache.get(cacheKey);
  if (cached) return cached;

  const config = PROVIDER_CONFIGS[providerId];
  if (!config) throw new Error(`Unknown provider: ${providerId}`);

  const provider = config.factory(apiKey);
  providerCache.set(cacheKey, provider);
  return provider;
}

export function getAllModels(): ModelInfo[] {
  const models: ModelInfo[] = [];
  for (const [id, config] of Object.entries(PROVIDER_CONFIGS)) {
    const dummyProvider = config.factory("dummy");
    models.push(...dummyProvider.getModels());
  }
  return models;
}

export function getProviderList() {
  return Object.entries(PROVIDER_CONFIGS).map(([id, config]) => ({
    id,
    name: config.name,
    description: config.description,
  }));
}
