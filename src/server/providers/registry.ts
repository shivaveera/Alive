import type { AIProvider, ModelInfo } from "./base";
import { AnthropicProvider } from "./anthropic";
import { OpenAIProvider } from "./openai";
import { GeminiProvider } from "./gemini";
import { DeepSeekProvider } from "./deepseek";
import { MistralProvider } from "./mistral";
import { DashScopeProvider } from "./dashscope";
import { MoonshotProvider } from "./moonshot";
import { TestProvider } from "./test";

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
  mistral: {
    name: "Mistral AI",
    description: "Mistral Large, Codestral models",
    factory: (key: string) => new MistralProvider(key),
  },
  dashscope: {
    name: "Alibaba DashScope",
    description: "Qwen, GLM, MiniMax via Coding Plan",
    factory: (key: string) => new DashScopeProvider(key),
  },
  moonshot: {
    name: "Moonshot (Kimi)",
    description: "Kimi K2.5, Kimi K2 Thinking — Moonshot AI",
    factory: (key: string) => new MoonshotProvider(key),
  },
} as const;

export type ProviderId = keyof typeof PROVIDER_CONFIGS;

const providerCache = new Map<string, AIProvider>();

export function getProvider(providerId: ProviderId, apiKey: string): AIProvider {
  if (process.env.AO_TEST_MODE === "1") {
    return new TestProvider(apiKey, providerId);
  }

  const cacheKey = `${providerId}:${apiKey.slice(0, 8)}`;
  const cached = providerCache.get(cacheKey);
  if (cached) return cached;

  const config = PROVIDER_CONFIGS[providerId];
  if (!config) throw new Error(`Unknown provider: ${providerId}`);

  const provider = config.factory(apiKey);
  providerCache.set(cacheKey, provider);
  return provider;
}

/** Clear cached provider instances for a given provider (e.g. after key rotation). */
export function clearProviderCache(providerId: string): void {
  for (const key of providerCache.keys()) {
    if (key.startsWith(`${providerId}:`)) {
      providerCache.delete(key);
    }
  }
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
