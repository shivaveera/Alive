import Anthropic from "@anthropic-ai/sdk";
import {
  type AIProvider,
  type ChatMessage,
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

export class AnthropicProvider implements ToolCallableProvider {
  name = "Anthropic";
  id = "anthropic";
  private client: Anthropic;

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey });
  }

  async sendMessage(options: SendMessageOptions): Promise<string> {
    const systemPrompt = options.systemPrompt ?? "";
    const messages = options.messages
      .filter((m) => m.role !== "system")
      .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));

    try {
      const requestOpts = options.signal ? { signal: options.signal } : undefined;
      const response = await this.client.messages.create({
        model: options.model,
        max_tokens: options.maxTokens ?? 4096,
        temperature: options.temperature,
        system: systemPrompt,
        messages,
      }, requestOpts);

      const textBlock = response.content.find((b) => b.type === "text");
      return textBlock?.text ?? "";
    } catch (e) {
      throw new ProviderError("anthropic", (e as Error).message);
    }
  }

  async *streamMessage(options: SendMessageOptions): AsyncGenerator<StreamChunk> {
    const systemPrompt = options.systemPrompt ?? "";
    const messages = options.messages
      .filter((m) => m.role !== "system")
      .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));

    try {
      const stream = this.client.messages.stream({
        model: options.model,
        max_tokens: options.maxTokens ?? 4096,
        temperature: options.temperature,
        system: systemPrompt,
        messages,
      }, options.signal ? { signal: options.signal } : undefined);

      for await (const event of stream) {
        if (
          event.type === "content_block_delta" &&
          event.delta.type === "text_delta"
        ) {
          yield { type: "text", content: event.delta.text };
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
    const systemPrompt = options.systemPrompt ?? "";

    // Build messages, converting tool results to Anthropic format
    const messages: Anthropic.MessageParam[] = [];
    for (const m of options.messages.filter((m) => m.role !== "system")) {
      messages.push({
        role: m.role as "user" | "assistant",
        content: m.content,
      });
    }

    // If we have tool results, append them as a user message with tool_result blocks
    if (options.toolResults?.length) {
      messages.push({
        role: "user",
        content: options.toolResults.map((tr) => ({
          type: "tool_result" as const,
          tool_use_id: tr.toolCallId,
          content: tr.content,
          is_error: tr.isError,
        })),
      });
    }

    // Convert tool definitions to Anthropic format
    const tools: Anthropic.Tool[] = (options.tools ?? []).map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: toolParamsToJsonSchema(t.parameters) as Anthropic.Tool.InputSchema,
    }));

    try {
      const requestOpts = options.signal ? { signal: options.signal } : undefined;
      const response = await this.client.messages.create({
        model: options.model,
        max_tokens: options.maxTokens ?? 4096,
        temperature: options.temperature,
        system: systemPrompt,
        messages,
        ...(tools.length > 0 ? { tools } : {}),
      }, requestOpts);

      // Extract text and tool calls from response
      let text = "";
      const toolCalls: ToolCall[] = [];

      for (const block of response.content) {
        if (block.type === "text") {
          text += block.text;
        } else if (block.type === "tool_use") {
          toolCalls.push({
            id: block.id,
            name: block.name,
            arguments: (block.input as Record<string, unknown>) ?? {},
          });
        }
      }

      return {
        text,
        toolCalls,
        stopReason: response.stop_reason === "tool_use" ? "tool_use" : "end_turn",
      };
    } catch (e) {
      throw new ProviderError("anthropic", (e as Error).message);
    }
  }

  getModels(): ModelInfo[] {
    return [
      { id: "claude-opus-4-6", name: "Claude Opus 4.6", provider: "anthropic", maxTokens: 32768, supportsStreaming: true },
      { id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", provider: "anthropic", maxTokens: 16384, supportsStreaming: true },
      { id: "claude-haiku-4-5-20251001", name: "Claude Haiku 4.5", provider: "anthropic", maxTokens: 8192, supportsStreaming: true },
    ];
  }

  async validateApiKey(apiKey: string): Promise<boolean> {
    try {
      const client = new Anthropic({ apiKey });
      await client.messages.create({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 1,
        messages: [{ role: "user", content: "hi" }],
      });
      return true;
    } catch {
      return false;
    }
  }
}
