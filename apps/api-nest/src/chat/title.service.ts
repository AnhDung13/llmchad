import { Injectable, Logger } from '@nestjs/common';
import { LlmClient } from './llm.client.js';

/** Ngắn hơn giới hạn 200 ký tự của title để vừa sidebar */
export const MAX_TITLE_CHARS = 80;
/** Tin nhắn dài chỉ cần phần đầu là đủ đoán chủ đề, lại đỡ tốn token */
const MAX_INPUT_CHARS = 1000;
const PROMPT =
  "Write a short title (at most 6 words) for a chat that starts with the user's message below. " +
  'Use the same language as the message. Reply with the title only: no quotes, no trailing period, no emoji.';

/** Đặt tên conversation từ tin nhắn đầu tiên: gọi LLM một lần, không stream */
@Injectable()
export class TitleService {
  private readonly logger = new Logger(TitleService.name);

  constructor(private readonly llm: LlmClient) {}

  /** null nếu LLM lỗi hoặc trả về chữ không dùng được: conversation giữ tên cũ. Không bao giờ reject */
  async generate(userMessage: string): Promise<string | null> {
    const input = userMessage.slice(0, MAX_INPUT_CHARS);
    try {
      const res = await this.llm.chatCompletions({
        stream: false,
        messages: [
          { role: 'system', content: PROMPT },
          { role: 'user', content: input },
        ],
        // Model suy luận (gpt-oss) mặc định nghĩ khá lâu; đặt tên không cần nghĩ nhiều
        reasoning_effort: 'low',
      });
      if (!res.ok) throw new Error(`LLM returned ${res.status}`);
      const body = (await res.json()) as {
        choices?: { message?: { content?: unknown } }[];
      };
      const raw = body.choices?.[0]?.message?.content;
      return cleanTitle(typeof raw === 'string' ? raw : null);
    } catch (e) {
      this.logger.warn(`Generate title failed: ${(e as Error).message}`);
      return null;
    }
  }
}

/** Lấy dòng đầu, bỏ ngoặc kép, dấu **, tiền tố "Title:", dấu câu cuối; null nếu không còn chữ */
export function cleanTitle(raw: string | null): string | null {
  if (raw === null) return null;
  let title =
    raw
      .trim()
      .split(/\r\n|\r|\n/)
      .map((l) => l.trim())
      .find((l) => l !== '') ?? '';
  title = title
    .replace(/^(title|tiêu đề)\s*:\s*/iu, '')
    // Giữ dấu ? ở cuối (tiêu đề dạng câu hỏi), bỏ ngoặc kép, ** và dấu câu khác ở hai đầu
    .replace(/^["'“”‘’*#`\s]+|["'“”‘’*`\s.。!！:;,]+$/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (title.length > MAX_TITLE_CHARS) {
    title = title.slice(0, MAX_TITLE_CHARS).trim() + '…';
  }
  return title === '' ? null : title;
}
