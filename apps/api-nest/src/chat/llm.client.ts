import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Một tool call trong tin assistant, đúng format OpenAI. `arguments` là chuỗi JSON do model sinh ra */
export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

/**
 * Một tin trong `messages` gửi cho LLM. Tin thường chỉ có role + content; tin assistant gọi tool có thêm
 * tool_calls; tin role=tool trả kết quả có tool_call_id. Field undefined thì JSON.stringify bỏ qua.
 */
export interface LLMMessage {
  role: string;
  content?: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

/** Gọi API OpenAI-compatible (LLM_BASE_URL + LLM_API_KEY), giống bean llmRestClient của Spring */
@Injectable()
export class LlmClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  readonly model: string;

  constructor(config: ConfigService) {
    this.baseUrl = config
      .getOrThrow<string>('LLM_BASE_URL')
      .replace(/\/+$/, '');
    this.apiKey = config.getOrThrow<string>('LLM_API_KEY');
    this.model = config.getOrThrow<string>('LLM_MODEL');
  }

  /** POST /chat/completions. Trả nguyên Response để nơi gọi tự đọc stream hoặc JSON */
  chatCompletions(
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Response> {
    return fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: this.model, ...body }),
      signal,
    });
  }
}
