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

export class OpenAIProvider implements ToolCallableProvider {
  name = "OpenAI";
  id = "openai";
  private client: OpenAI;

  constructor(apiKey: string) {
    this.client = new OpenAI({ apiKey });
  }

  private buildTokenLimit(model: string, maxTokens?: number) {
    const tokenLimit = maxTokens ?? 4096;

    // GPT-5 and reasoning-class OpenAI models use max_completion_tokens
    // instead of max_tokens on the chat completions API.
    if (/^(gpt-5|o1|o3)/i.test(model)) {
      return { max_completion_tokens: tokenLimit };
    }

    return { max_tokens: tokenLimit };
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
        ...this.buildTokenLimit(options.model, options.maxTokens),
        temperature: options.temperature,
        messages,
      }, requestOpts);

      return response.choices[0]?.message?.content ?? "";
    } catch (e) {
      throw new ProviderError("openai", (e as Error).message);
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
        ...this.buildTokenLimit(options.model, options.maxTokens),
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

    // OpenAI requires tool result messages to be preceded by the assistant
    // message that declared the corresponding tool_calls.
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

    // Convert tool definitions to OpenAI function calling format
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
        ...this.buildTokenLimit(options.model, options.maxTokens),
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
          arguments: JSON.parse(tc.function.arguments || "{}") as Record<
            string,
            unknown
          >,
        }));

      const hasToolCalls = toolCalls.length > 0;
      return {
        text,
        toolCalls,
        stopReason: hasToolCalls ? "tool_use" : "end_turn",
      };
    } catch (e) {
      throw new ProviderError("openai", (e as Error).message);
    }
  }

  getModels(): ModelInfo[] {
    return [
      { id: "gpt-5.4-nano", name: "GPT-5.4 Nano", provider: "openai", maxTokens: 16384, supportsStreaming: true },
      { id: "gpt-4o", name: "GPT-4o", provider: "openai", maxTokens: 16384, supportsStreaming: true },
      { id: "gpt-4o-mini", name: "GPT-4o Mini", provider: "openai", maxTokens: 16384, supportsStreaming: true },
      { id: "o1", name: "o1", provider: "openai", maxTokens: 100000, supportsStreaming: true },
      { id: "o3-mini", name: "o3 Mini", provider: "openai", maxTokens: 100000, supportsStreaming: true },
    ];
  }

  async validateApiKey(apiKey: string): Promise<boolean> {
    try {
      const client = new OpenAI({ apiKey });
      await client.models.list();
      return true;
    } catch {
      return false;
    }
  }
}
