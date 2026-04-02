import OpenAI from "openai";
import {
  type AIProvider,
  type ModelInfo,
  type SendMessageOptions,
  type StreamChunk,
  ProviderError,
} from "./base";

export class KimiProvider implements AIProvider {
  name = "Moonshot Kimi";
  id = "kimi";
  private client: OpenAI;

  constructor(apiKey: string) {
    this.client = new OpenAI({
      apiKey,
      baseURL: "https://api.moonshot.cn/v1",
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
      const response = await this.client.chat.completions.create({
        model: options.model,
        max_tokens: options.maxTokens ?? 4096,
        temperature: options.temperature,
        messages,
      });

      return response.choices[0]?.message?.content ?? "";
    } catch (e) {
      throw new ProviderError("kimi", (e as Error).message);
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
      const stream = await this.client.chat.completions.create({
        model: options.model,
        max_tokens: options.maxTokens ?? 4096,
        temperature: options.temperature,
        messages,
        stream: true,
      });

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
      { id: "moonshot-v1-128k", name: "Kimi 128K", provider: "kimi", maxTokens: 8192, supportsStreaming: true },
      { id: "moonshot-v1-32k", name: "Kimi 32K", provider: "kimi", maxTokens: 8192, supportsStreaming: true },
      { id: "moonshot-v1-8k", name: "Kimi 8K", provider: "kimi", maxTokens: 8192, supportsStreaming: true },
    ];
  }

  async validateApiKey(apiKey: string): Promise<boolean> {
    try {
      const client = new OpenAI({ apiKey, baseURL: "https://api.moonshot.cn/v1" });
      await client.models.list();
      return true;
    } catch {
      return false;
    }
  }
}
