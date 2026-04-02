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
