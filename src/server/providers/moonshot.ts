import OpenAI from "openai";
import {
  type AIProvider,
  type ModelInfo,
  type SendMessageOptions,
  type SendMessageWithToolsOptions,
  type StreamChunk,
  type ToolCall,
  type ToolCallableProvider,
  type ToolCallResponse,
  ProviderError,
  toolParamsToJsonSchema,
} from "./base";

const MOONSHOT_BASE_URL = "https://api.moonshot.ai/v1";

export class MoonshotProvider implements ToolCallableProvider {
  name = "Moonshot (Kimi)";
  id = "moonshot";
  private client: OpenAI;

  constructor(apiKey: string) {
    this.client = new OpenAI({
      apiKey,
      baseURL: MOONSHOT_BASE_URL,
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
      throw new ProviderError("moonshot", (e as Error).message);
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

  async sendMessageWithTools(
    options: SendMessageWithToolsOptions,
  ): Promise<ToolCallResponse> {
    const messages: OpenAI.ChatCompletionMessageParam[] = options.messages.map(
      (m) => ({ role: m.role, content: m.content }),
    );

    if (options.systemPrompt) {
      messages.unshift({ role: "system", content: options.systemPrompt });
    }

    if (options.toolResults?.length && options.previousToolCalls?.length) {
      messages.push({
        role: "assistant",
        content: null,
        tool_calls: options.previousToolCalls.map((tc) => ({
          id: tc.id,
          type: "function" as const,
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments),
          },
        })),
      });
    }

    if (options.toolResults?.length) {
      for (const tr of options.toolResults) {
        messages.push({
          role: "tool",
          tool_call_id: tr.toolCallId,
          content: tr.content,
        });
      }
    }

    const tools: OpenAI.ChatCompletionTool[] = (options.tools ?? []).map(
      (t) => ({
        type: "function" as const,
        function: {
          name: t.name,
          description: t.description,
          parameters: toolParamsToJsonSchema(t.parameters),
        },
      }),
    );

    try {
      const requestOpts = options.signal ? { signal: options.signal } : undefined;
      const response = await this.client.chat.completions.create({
        model: options.model,
        max_tokens: options.maxTokens ?? 4096,
        temperature: options.temperature,
        messages,
        ...(tools.length > 0 ? { tools } : {}),
      }, requestOpts);

      const choice = response.choices[0];
      const text = choice?.message?.content ?? "";
      const toolCalls: ToolCall[] = (choice?.message?.tool_calls ?? [])
        .filter((tc): tc is OpenAI.ChatCompletionMessageToolCall & { type: "function" } =>
          tc.type === "function",
        )
        .map((tc) => ({
          id: tc.id,
          name: tc.function.name,
          arguments: JSON.parse(tc.function.arguments || "{}") as Record<string, unknown>,
        }));

      return {
        text,
        toolCalls,
        stopReason: toolCalls.length > 0 ? "tool_use" : "end_turn",
      };
    } catch (e) {
      throw new ProviderError("moonshot", (e as Error).message);
    }
  }

  getModels(): ModelInfo[] {
    return [
      { id: "kimi-k2.5", name: "Kimi K2.5", provider: "moonshot", maxTokens: 16384, supportsStreaming: true },
      { id: "kimi-latest", name: "Kimi Latest", provider: "moonshot", maxTokens: 16384, supportsStreaming: true },
      { id: "kimi-k2-thinking", name: "Kimi K2 Thinking", provider: "moonshot", maxTokens: 16384, supportsStreaming: true },
      { id: "kimi-k2-thinking-turbo", name: "Kimi K2 Thinking Turbo", provider: "moonshot", maxTokens: 16384, supportsStreaming: true },
      { id: "moonshot-v1-128k", name: "Moonshot V1 128K", provider: "moonshot", maxTokens: 16384, supportsStreaming: true },
    ];
  }

  async validateApiKey(apiKey: string): Promise<boolean> {
    try {
      const client = new OpenAI({ apiKey, baseURL: MOONSHOT_BASE_URL });
      await client.models.list();
      return true;
    } catch {
      return false;
    }
  }
}
