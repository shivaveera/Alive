import OpenAI from "openai";
import {
  type AIProvider,
  type ModelInfo,
  type SendMessageOptions,
  type StreamChunk,
  ProviderError,
} from "./base";

const DASHSCOPE_BASE_URL = "https://coding-intl.dashscope.aliyuncs.com/v1";

export class DashScopeProvider implements AIProvider {
  name = "Alibaba DashScope";
  id = "dashscope";
  private client: OpenAI;

  constructor(apiKey: string) {
    this.client = new OpenAI({
      apiKey,
      baseURL: DASHSCOPE_BASE_URL,
    });
  }

  async sendMessage(options: SendMessageOptions): Promise<string> {
    const messages = options.messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    if (options.systemPrompt) {
      messages.unshift({ role: "system", content: options.systemPrompt });
    }

    try {
      const requestOpts = options.signal ? { signal: options.signal } : undefined;
      const response = await this.client.chat.completions.create({
        model: options.model,
        max_tokens: options.maxTokens ?? 4096,
        temperature: options.temperature,
        messages,
      }, requestOpts);

      return response.choices[0]?.message?.content ?? "";
    } catch (e) {
      throw new ProviderError("dashscope", (e as Error).message);
    }
  }

  async *streamMessage(options: SendMessageOptions): AsyncGenerator<StreamChunk> {
    const messages = options.messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    if (options.systemPrompt) {
      messages.unshift({ role: "system", content: options.systemPrompt });
    }

    try {
      const requestOpts = options.signal ? { signal: options.signal } : undefined;
      const stream = await this.client.chat.completions.create({
        model: options.model,
        max_tokens: options.maxTokens ?? 4096,
        temperature: options.temperature,
        messages,
        stream: true,
      }, requestOpts);

      for await (const chunk of stream) {
        const content = chunk.choices[0]?.delta?.content;
        if (content) {
          yield { type: "text", content };
        }
      }
      yield { type: "done", content: "" };
    } catch (e) {
      yield { type: "error", content: (e as Error).message };
    }
  }

  getModels(): ModelInfo[] {
    return [
      // Qwen models
      { id: "qwen3.5-plus", name: "Qwen 3.5 Plus", provider: "dashscope", maxTokens: 8192, supportsStreaming: true },
      { id: "qwen3-max-2026-01-23", name: "Qwen 3 Max", provider: "dashscope", maxTokens: 8192, supportsStreaming: true },
      { id: "qwen3-coder-next", name: "Qwen 3 Coder Next", provider: "dashscope", maxTokens: 8192, supportsStreaming: true },
      { id: "qwen3-coder-plus", name: "Qwen 3 Coder Plus", provider: "dashscope", maxTokens: 8192, supportsStreaming: true },
      // Zhipu models
      { id: "glm-5", name: "GLM-5 (Zhipu)", provider: "dashscope", maxTokens: 8192, supportsStreaming: true },
      { id: "glm-4.7", name: "GLM-4.7 (Zhipu)", provider: "dashscope", maxTokens: 8192, supportsStreaming: true },
      // Kimi
      { id: "kimi-k2.5", name: "Kimi K2.5", provider: "dashscope", maxTokens: 8192, supportsStreaming: true },
      // MiniMax
      { id: "MiniMax-M2.5", name: "MiniMax M2.5", provider: "dashscope", maxTokens: 8192, supportsStreaming: true },
    ];
  }

  async validateApiKey(apiKey: string): Promise<boolean> {
    try {
      const client = new OpenAI({ apiKey, baseURL: DASHSCOPE_BASE_URL });
      await client.models.list();
      return true;
    } catch {
      return false;
    }
  }
}
