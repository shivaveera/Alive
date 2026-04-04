import { GoogleGenerativeAI } from "@google/generative-ai";
import {
  type AIProvider,
  type ModelInfo,
  type SendMessageOptions,
  type StreamChunk,
  ProviderError,
} from "./base";

export class GeminiProvider implements AIProvider {
  name = "Google Gemini";
  id = "gemini";
  private client: GoogleGenerativeAI;

  constructor(apiKey: string) {
    this.client = new GoogleGenerativeAI(apiKey);
  }

  async sendMessage(options: SendMessageOptions): Promise<string> {
    if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    try {
      const model = this.client.getGenerativeModel({
        model: options.model,
        systemInstruction: options.systemPrompt,
      });

      const history = options.messages
        .filter((m) => m.role !== "system")
        .slice(0, -1)
        .map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content }],
        }));

      const lastMessage = options.messages[options.messages.length - 1];
      const chat = model.startChat({ history });
      const result = await chat.sendMessage(lastMessage?.content ?? "");
      return result.response.text();
    } catch (e) {
      throw new ProviderError("gemini", (e as Error).message);
    }
  }

  async *streamMessage(options: SendMessageOptions): AsyncGenerator<StreamChunk> {
    if (options.signal?.aborted) { yield { type: "error", content: "Aborted" }; return; }
    try {
      const model = this.client.getGenerativeModel({
        model: options.model,
        systemInstruction: options.systemPrompt,
      });

      const history = options.messages
        .filter((m) => m.role !== "system")
        .slice(0, -1)
        .map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content }],
        }));

      const lastMessage = options.messages[options.messages.length - 1];
      const chat = model.startChat({ history });
      const result = await chat.sendMessageStream(lastMessage?.content ?? "");

      for await (const chunk of result.stream) {
        const text = chunk.text();
        if (text) {
          yield { type: "text", content: text };
        }
      }
      yield { type: "done", content: "" };
    } catch (e) {
      yield { type: "error", content: (e as Error).message };
    }
  }

  getModels(): ModelInfo[] {
    return [
      { id: "gemini-2.0-flash", name: "Gemini 2.0 Flash", provider: "gemini", maxTokens: 8192, supportsStreaming: true },
      { id: "gemini-2.0-pro", name: "Gemini 2.0 Pro", provider: "gemini", maxTokens: 8192, supportsStreaming: true },
      { id: "gemini-1.5-pro", name: "Gemini 1.5 Pro", provider: "gemini", maxTokens: 8192, supportsStreaming: true },
    ];
  }

  async validateApiKey(apiKey: string): Promise<boolean> {
    try {
      const client = new GoogleGenerativeAI(apiKey);
      const model = client.getGenerativeModel({ model: "gemini-2.0-flash" });
      await model.generateContent("hi");
      return true;
    } catch {
      return false;
    }
  }
}
