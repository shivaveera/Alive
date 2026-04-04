export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface StreamChunk {
  type: "text" | "done" | "error";
  content: string;
}

export interface ModelInfo {
  id: string;
  name: string;
  provider: string;
  maxTokens: number;
  supportsStreaming: boolean;
}

export interface SendMessageOptions {
  messages: ChatMessage[];
  model: string;
  maxTokens?: number;
  temperature?: number;
  systemPrompt?: string;
  /** Optional abort signal for cancellation support. */
  signal?: AbortSignal;
}

export interface AIProvider {
  name: string;
  id: string;
  sendMessage(options: SendMessageOptions): Promise<string>;
  streamMessage(
    options: SendMessageOptions,
  ): AsyncGenerator<StreamChunk, void, unknown>;
  getModels(): ModelInfo[];
  validateApiKey(apiKey: string): Promise<boolean>;
}

// ── Tool Calling Types ──────────────────────────────────────────────

export interface ToolParameter {
  name: string;
  type: "string" | "number" | "boolean" | "object" | "array";
  description: string;
  required?: boolean;
  enum?: string[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: ToolParameter[];
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ToolResult {
  toolCallId: string;
  content: string;
  isError?: boolean;
}

export interface SendMessageWithToolsOptions extends SendMessageOptions {
  tools?: ToolDefinition[];
  toolResults?: ToolResult[];
  previousToolCalls?: ToolCall[];
}

export interface ToolCallResponse {
  text: string;
  toolCalls: ToolCall[];
  stopReason: "end_turn" | "tool_use";
}

export interface ToolCallableProvider extends AIProvider {
  sendMessageWithTools(
    options: SendMessageWithToolsOptions,
  ): Promise<ToolCallResponse>;
}

export function isToolCallableProvider(
  provider: AIProvider,
): provider is ToolCallableProvider {
  return "sendMessageWithTools" in provider;
}

/** Convert ToolParameter[] to a JSON Schema properties object. */
export function toolParamsToJsonSchema(params: ToolParameter[]): {
  type: "object";
  properties: Record<string, unknown>;
  required: string[];
} {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const p of params) {
    properties[p.name] = {
      type: p.type,
      description: p.description,
      ...(p.enum ? { enum: p.enum } : {}),
    };
    if (p.required !== false) required.push(p.name);
  }
  return { type: "object", properties, required };
}

// ── Errors ──────────────────────────────────────────────────────────

export class ProviderError extends Error {
  constructor(
    public provider: string,
    message: string,
    public statusCode?: number,
  ) {
    super(`[${provider}] ${message}`);
    this.name = "ProviderError";
  }
}

// ── Error Classification ──────────────────────────────────────────

export type AIErrorType =
  | "api.error"
  | "api.rate-limit"
  | "api.timeout"
  | "api.invalid-response"
  | "api.missing-key"
  | "model.error";

export interface ClassifiedAIError {
  type: AIErrorType;
  provider: string;
  model?: string;
  message: string;
  retryable: boolean;
  statusCode?: number;
}

/** Classify a provider/API error into a structured type */
export function classifyAIError(error: unknown, provider: string, model?: string): ClassifiedAIError {
  const msg = error instanceof Error ? error.message : String(error);
  const statusCode = error instanceof ProviderError ? error.statusCode : undefined;

  // Rate limit
  if (statusCode === 429 || /rate.?limit|too many requests|quota exceeded/i.test(msg)) {
    return { type: "api.rate-limit", provider, model, message: `Rate limit hit for ${provider}. Try again shortly.`, retryable: true, statusCode };
  }
  // Timeout
  if (/timeout|timed?.out|ETIMEDOUT|ECONNABORTED/i.test(msg)) {
    return { type: "api.timeout", provider, model, message: `Request to ${provider} timed out.`, retryable: true, statusCode };
  }
  // Missing key
  if (/api.?key|unauthorized|authentication|401|403/i.test(msg)) {
    return { type: "api.missing-key", provider, model, message: `Invalid or missing API key for ${provider}.`, retryable: false, statusCode: statusCode ?? 401 };
  }
  // Invalid response / parse error
  if (/parse|json|unexpected token|invalid response|malformed/i.test(msg)) {
    return { type: "api.invalid-response", provider, model, message: `${provider} returned an invalid response.`, retryable: true, statusCode };
  }
  // Unsupported request parameters / shape
  if (/unsupported parameter|unknown parameter|invalid parameter/i.test(msg)) {
    return { type: "api.error", provider, model, message: msg, retryable: false, statusCode };
  }
  // Model-specific errors
  if (/model.*not found|model.*unavailable|model.*does not exist|model.*not supported|The model .* does not exist/i.test(msg)) {
    return { type: "model.error", provider, model, message: `Model "${model ?? "unknown"}" is not available on ${provider}.`, retryable: false, statusCode };
  }
  // Server errors
  if (statusCode && statusCode >= 500) {
    return { type: "api.error", provider, model, message: `${provider} server error (${statusCode}).`, retryable: true, statusCode };
  }
  // Generic
  return { type: "api.error", provider, model, message: msg, retryable: false, statusCode };
}
