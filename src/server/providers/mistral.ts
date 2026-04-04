import { Mistral } from "@mistralai/mistralai";
import {
  type AIProvider,
  type ModelInfo,
  type SendMessageOptions,
  type StreamChunk,
  ProviderError,
} from "./base";

export class MistralProvider implements AIProvider {
  name = "Mistral AI";
  id = "mistral";
  private client: Mistral;

  constructor(apiKey: string) {
    this.client = new Mistral({ apiKey });
  }

  async sendMessage(options: SendMessageOptions): Promise<string> {
    if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");

    const messages = options.messages.map((m) => ({
      role: m.role as "system" | "user" | "assistant",
      content: m.content,
    }));

    if (options.systemPrompt) {
      messages.unshift({ role: "system", content: options.systemPrompt });
    }

    try {
      const response = await this.client.chat.complete({
        model: options.model,
        maxTokens: options.maxTokens ?? 4096,
        temperature: options.temperature,
        messages,
      });

      return (response.choices?.[0]?.message?.content as string) ?? "";
    } catch (e) {
      throw new ProviderError("mistral", (e as Error).message);
    }
  }

  async *streamMessage(options: SendMessageOptions): AsyncGenerator<StreamChunk> {
    if (options.signal?.aborted) { yield { type: "error", content: "Aborted" }; return; }

    const messages = options.messages.map((m) => ({
      role: m.role as "system" | "user" | "assistant",
      content: m.content,
    }));

    if (options.systemPrompt) {
      messages.unshift({ role: "system", content: options.systemPrompt });
    }

    try {
      const stream = await this.client.chat.stream({
        model: options.model,
        maxTokens: options.maxTokens ?? 4096,
        temperature: options.temperature,
        messages,
      });

      for await (const event of stream) {
        const content = event.data.choices[0]?.delta?.content;
        if (content) {
          yield { type: "text", content: content as string };
        }
      }
      yield { type: "done", content: "" };
    } catch (e) {
      yield { type: "error", content: (e as Error).message };
    }
  }

  getModels(): ModelInfo[] {
    return [
      { id: "mistral-large-latest", name: "Mistral Large", provider: "mistral", maxTokens: 8192, supportsStreaming: true },
      { id: "codestral-latest", name: "Codestral", provider: "mistral", maxTokens: 8192, supportsStreaming: true },
      { id: "mistral-small-latest", name: "Mistral Small", provider: "mistral", maxTokens: 8192, supportsStreaming: true },
    ];
  }

  async validateApiKey(apiKey: string): Promise<boolean> {
    try {
      const client = new Mistral({ apiKey });
      await client.models.list();
      return true;
    } catch {
      return false;
    }
  }
}
