import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Response } from 'express';
import type { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';
import { MessageKey } from '../common/message-key.js';
import { REDIS } from '../redis/redis.module.js';
import { ConversationService } from './conversation.service.js';
import { LlmClient, type LLMMessage, type ToolCall } from './llm.client.js';
import {
  type Message,
  MessageService,
  type Source,
} from './message.service.js';
import type { SearchResult, WebSearchProvider } from './search/web-search.js';
import { WebSearchProviders } from './search/web-search.js';
import { TitleService } from './title.service.js';

const STREAM_TTL_SECONDS = 5 * 60;
const TITLE_WAIT_MS = 5000;
/** Chờ XREAD BLOCK mỗi lần, như Spring (2 giây) */
const READ_BLOCK_MS = 2000;
/** Số lần gọi LLM tối đa trong một lượt trả lời. Vòng cuối không gửi tools để model buộc phải trả lời */
const MAX_ROUNDS = 3;
const WEB_SEARCH = 'web_search';
/** Mỗi đoạn trích gửi cho model tối đa bấy nhiêu ký tự: kết quả search lặp lại trong mọi vòng sau, dễ vượt giới hạn token/phút */
const MAX_CONTENT_CHARS = 600;
const CITE_HINT =
  'Cite every fact you use from these results with its id in square brackets ' +
  'at the end of the sentence, e.g. [1] or [2][4]. Do not write URLs.';
/** Vòng cuối không có tools: không nhắc thì model hay vẫn muốn tìm tiếp và trả về rỗng */
const FINAL_ROUND_PROMPT =
  'You cannot search any more. Answer the user now using the search results above. ' +
  'If they are not enough, say briefly what you found and what is missing.';
const TOOLS = [
  {
    type: 'function',
    function: {
      name: WEB_SEARCH,
      description:
        'Search the web for up-to-date information. Returns a list of pages with title, url and an excerpt.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description:
              'Search query, in the language most likely to find good results',
          },
        },
        required: ['query'],
      },
    },
  },
];

export interface MessageRequest {
  content: string;
  searchProvider?: string | null;
}

/** Kết quả một lần gọi LLM: chữ của riêng vòng này và các tool call model muốn chạy */
interface Round {
  text: string;
  toolCalls: ToolCall[];
}

/** Gom các mảnh delta.tool_calls[i] của stream: id, name đến ở mảnh đầu, arguments đến từng mảnh */
interface ToolCallParts {
  id?: string;
  name?: string;
  arguments: string;
}

type Delta = {
  content?: unknown;
  reasoning?: unknown;
  reasoning_content?: unknown;
  tool_calls?: {
    index?: unknown;
    id?: unknown;
    function?: { name?: unknown; arguments?: unknown };
  }[];
};

/**
 * Gửi tin nhắn và stream câu trả lời (SSE), giống StreamingService.java:
 * - producer gọi LLM (kèm web search nếu có), đẩy từng mảnh vào Redis Stream `chat:stream:<userMessageId>`
 * - consumer đọc Redis Stream (XREAD BLOCK, connection riêng) và ghi ra SSE cho trình duyệt
 * Người dùng bấm Dừng (đóng kết nối) → cả hai dừng, huỷ luôn request tới LLM, không lưu câu trả lời.
 */
@Injectable()
export class StreamingService {
  private readonly logger = new Logger(StreamingService.name);

  constructor(
    private readonly conversations: ConversationService,
    private readonly messages: MessageService,
    private readonly llm: LlmClient,
    private readonly titles: TitleService,
    private readonly searchProviders: WebSearchProviders,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** Lỗi trước khi stream bắt đầu (404...) vẫn ném ra để trả JSON có envelope */
  async stream(
    userId: string,
    conversationId: string,
    req: MessageRequest,
    res: Response,
  ): Promise<void> {
    await this.conversations.getConversation(userId, conversationId);
    const userMessage = await this.messages.insertMessage(
      conversationId,
      'user',
      req.content,
      null,
    );
    const searchProvider = this.searchProviders.find(req.searchProvider);
    const history: LLMMessage[] = [];
    if (searchProvider) {
      history.push({ role: 'system', content: webSearchPrompt() });
    }
    const stored = await this.messages.listMessages(conversationId);
    for (const m of stored) history.push({ role: m.role, content: m.content });
    // Tin đầu tiên của conversation → đặt tên song song với lúc model trả lời
    const title =
      stored.length === 1 ? this.titles.generate(req.content) : null;

    const key = `chat:stream:${userMessage.id}`;
    const stop = new AbortController();
    res.on('close', () => stop.abort());

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      // Caddy/nginx không gom response lại rồi mới gửi
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();

    void this.produce(
      key,
      conversationId,
      history,
      searchProvider,
      title,
      stop.signal,
    );
    await this.consume(key, res, stop);
  }

  /** Đọc Redis Stream và ghi ra SSE tới khi gặp done/error hoặc người dùng đóng kết nối */
  private async consume(
    key: string,
    res: Response,
    stop: AbortController,
  ): Promise<void> {
    // XREAD BLOCK giữ connection: dùng connection riêng để không chặn các lệnh Redis khác
    const conn = this.redis.duplicate();
    const onAbort = () => conn.disconnect();
    stop.signal.addEventListener('abort', onAbort, { once: true });
    let lastId = '0';
    try {
      while (!stop.signal.aborted) {
        const reply = await conn.xread(
          'BLOCK',
          READ_BLOCK_MS,
          'STREAMS',
          key,
          lastId,
        );
        if (!reply) continue;
        for (const [, entries] of reply) {
          for (const [id, flat] of entries) {
            lastId = id;
            const fields = toFields(flat);
            switch (fields.type) {
              case 'reasoning':
              case 'delta':
                send(res, fields.type, JSON.stringify({ text: fields.text }));
                break;
              case 'title':
                send(res, 'title', JSON.stringify({ title: fields.title }));
                break;
              case 'search':
                send(res, 'search', JSON.stringify({ query: fields.query }));
                break;
              // Đã là chuỗi JSON {"sources": [...]}, gửi nguyên văn như "done"
              case 'sources':
                send(res, 'sources', fields.sources);
                break;
              case 'done':
                send(res, 'done', fields.message);
                res.end();
                return;
              case 'error':
                send(
                  res,
                  'error',
                  JSON.stringify({ message: MessageKey.LLM_FAILED }),
                );
                res.end();
                return;
              default:
                this.logger.warn(
                  `Unknown record type ${fields.type} in ${key}`,
                );
            }
          }
        }
      }
    } catch (e) {
      // Bị disconnect vì người dùng đóng kết nối thì không phải lỗi
      if (!stop.signal.aborted) {
        this.logger.error(`Read stream ${key} failed`, e as Error);
        stop.abort();
        res.end();
      }
    } finally {
      stop.signal.removeEventListener('abort', onAbort);
      conn.disconnect();
    }
  }

  /**
   * Một lượt trả lời: gọi LLM, nếu model gọi web_search thì tìm bằng provider đã chọn, đưa kết quả lại cho model rồi
   * gọi tiếp, đến khi model trả lời mà không gọi tool nữa. Chữ của mọi vòng đều đã stream cho người dùng nên đều được
   * lưu. `searchProvider` null = không cho model gọi tool. Không bao giờ reject.
   */
  private async produce(
    key: string,
    conversationId: string,
    history: LLMMessage[],
    searchProvider: WebSearchProvider | null,
    title: Promise<string | null> | null,
    signal: AbortSignal,
  ): Promise<void> {
    const messages = [...history];
    const full = { text: '', reasoning: '' };
    const sources: Source[] = [];
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        // Người dùng dừng trong lúc đang search → không gọi LLM thêm vòng nữa
        if (signal.aborted) return;
        const allowTools = searchProvider !== null && round < MAX_ROUNDS - 1;
        // Nhắc ở cuối request (không lưu vào messages): model nhỏ hay quên trích dẫn, và vòng cuối hay đòi tìm tiếp
        const reminder = (
          (sources.length === 0 ? '' : CITE_HINT + ' ') +
          (searchProvider !== null && !allowTools ? FINAL_ROUND_PROMPT : '')
        ).trim();
        const request = reminder
          ? [...messages, { role: 'system', content: reminder }]
          : messages;

        const result = await this.streamOnce(
          key,
          request,
          allowTools,
          signal,
          full,
        );
        if (!result) return; // LLM lỗi (đã gửi error) hoặc người dùng đã dừng
        // Không gửi tools mà model vẫn trả tool_calls (hay gặp ở vòng cuối) → bỏ qua, không search vô ích
        if (result.toolCalls.length === 0 || !allowTools) break;

        messages.push({
          role: 'assistant',
          content: result.text === '' ? undefined : result.text,
          tool_calls: result.toolCalls,
        });
        for (const call of result.toolCalls) {
          if (signal.aborted) return;
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: await this.runTool(key, call, searchProvider!, sources),
          });
        }
        // Model đã viết dở một đoạn trước khi gọi tool → tách đoạn trả lời tiếp theo xuống dòng mới
        if (full.text !== '' && !full.text.endsWith('\n')) {
          full.text += '\n\n';
          await this.add(key, { type: 'delta', text: '\n\n' });
        }
      }

      const assistant = await this.messages.insertMessage(
        conversationId,
        'assistant',
        full.text,
        full.reasoning === '' ? null : full.reasoning,
        sources.length === 0 ? null : sources,
      );
      await this.conversations.touch(conversationId);
      // Gửi title trước done: consumer dừng đọc ở done, frontend cũng tải lại danh sách ngay sau done
      const newTitle = await awaitTitle(title);
      if (newTitle) {
        await this.conversations.setTitle(conversationId, newTitle);
        await this.add(key, { type: 'title', title: newTitle });
      }
      await this.add(key, {
        type: 'done',
        message: JSON.stringify(assistant satisfies Message),
      });
    } catch (e) {
      if (signal.aborted) return; // fetch tới LLM bị huỷ vì người dùng bấm Dừng
      this.logger.error(`LLM stream ${key} failed`, e as Error);
      await this.addError(key);
    } finally {
      await this.redis.expire(key, STREAM_TTL_SECONDS).catch(() => undefined);
    }
  }

  /** Gọi LLM một lần, đẩy reasoning/delta vào Redis. Trả null nếu LLM lỗi (đã gửi error) hoặc người dùng đã dừng */
  private async streamOnce(
    key: string,
    messages: LLMMessage[],
    allowTools: boolean,
    signal: AbortSignal,
    full: { text: string; reasoning: string },
  ): Promise<Round | null> {
    const response = await this.llm.chatCompletions(
      { stream: true, messages, ...(allowTools ? { tools: TOOLS } : {}) },
      signal,
    );
    if (!response.ok || !response.body) {
      this.logger.error(
        `LLM returned ${response.status}: ${await response.text()}`,
      );
      await this.addError(key);
      return null;
    }

    let roundText = '';
    const parts = new Map<number, ToolCallParts>();
    for await (const line of readLines(response.body)) {
      if (signal.aborted) return null;
      if (!line.startsWith('data:')) continue;
      const raw = line.slice(5).trim();
      if (raw === '[DONE]') break;

      const chunk = JSON.parse(raw) as { choices?: { delta?: Delta }[] };
      const delta = chunk.choices?.[0]?.delta ?? {};
      // Groq / OpenRouter dùng "reasoning", DeepSeek / vLLM dùng "reasoning_content"
      const reasoning =
        textOf(delta.reasoning) ?? textOf(delta.reasoning_content);
      if (reasoning !== null) {
        full.reasoning += reasoning;
        await this.add(key, { type: 'reasoning', text: reasoning });
      }
      const text = textOf(delta.content);
      if (text !== null) {
        roundText += text;
        full.text += text;
        await this.add(key, { type: 'delta', text });
      }
      for (const tc of delta.tool_calls ?? []) {
        const id = textOf(tc.id);
        const lastKey = parts.size === 0 ? -1 : Math.max(...parts.keys());
        // Vài provider (vd. Gemini) không gửi `index`: mảnh có id mới là call mới, còn lại nối vào call trước
        const index =
          typeof tc.index === 'number'
            ? tc.index
            : parts.size === 0 || (id !== null && id !== parts.get(lastKey)!.id)
              ? parts.size
              : lastKey;
        let p = parts.get(index);
        if (!p) {
          p = { arguments: '' };
          parts.set(index, p);
        }
        if (id !== null) p.id = id;
        const name = textOf(tc.function?.name);
        if (name !== null) p.name = name;
        const args = textOf(tc.function?.arguments);
        if (args !== null) p.arguments += args;
      }
    }
    if (signal.aborted) return null;

    const toolCalls = [...parts.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, p]) => p)
      .filter((p) => p.name !== undefined)
      .map((p): ToolCall => ({
        id: p.id ?? `call_${randomUUID()}`,
        type: 'function',
        function: { name: p.name!, arguments: p.arguments || '{}' },
      }));
    return { text: roundText, toolCalls };
  }

  /** Chạy một tool call, trả về nội dung tin role=tool. Lỗi thì báo cho model biết thay vì làm hỏng cả lượt trả lời */
  private async runTool(
    key: string,
    call: ToolCall,
    searchProvider: WebSearchProvider,
    sources: Source[],
  ): Promise<string> {
    this.logger.log(
      `Stream ${key} tool call ${call.function.name} ${call.function.arguments}`,
    );
    if (call.function.name !== WEB_SEARCH) {
      return toolError(`Unknown tool: ${call.function.name}`);
    }
    let query: string;
    try {
      const args = JSON.parse(call.function.arguments) as { query?: unknown };
      query = typeof args?.query === 'string' ? args.query.trim() : '';
    } catch {
      return toolError('Invalid arguments, expected {"query": string}');
    }
    if (query === '') return toolError('Missing query');

    await this.add(key, { type: 'search', query });
    let results: SearchResult[];
    try {
      results = await searchProvider.search(query);
    } catch (e) {
      this.logger.warn(
        `${searchProvider.id} search failed for ${key}: ${(e as Error).message}`,
      );
      // Vẫn gửi sources rỗng để frontend tắt dòng "Đang tìm"
      await this.addSources(key, []);
      return toolError(
        'Web search failed, answer from your own knowledge and say so',
      );
    }

    // Số của một nguồn = vị trí của nó trong `sources` + 1, giữ nguyên qua mọi lần tìm của lượt trả lời,
    // nên [n] model ghi trong câu trả lời khớp với Message.sources[n - 1] ở frontend. URL trùng thì dùng lại số cũ.
    const added: Source[] = [];
    const forModel = results.map((r) => {
      let id = sources.findIndex((s) => s.url === r.url) + 1;
      if (id === 0) {
        const source = { title: r.title, url: r.url };
        sources.push(source);
        added.push(source);
        id = sources.length;
      }
      return {
        id,
        title: r.title,
        url: r.url,
        content: truncate(r.content, MAX_CONTENT_CHARS),
      };
    });
    // Chỉ gửi nguồn mới: frontend nối vào cuối danh sách, nên thứ tự (và số) khớp với backend
    await this.addSources(key, added);
    // `instructions` nhắc lại cách trích dẫn ngay cạnh dữ liệu: model nhỏ hay quên system prompt
    return JSON.stringify({
      query,
      instructions: CITE_HINT,
      results: forModel,
    });
  }

  /** XADD key * field value ...: cùng format record với Spring */
  private async add(
    key: string,
    fields: Record<string, string>,
  ): Promise<void> {
    await this.redis.xadd(key, '*', ...Object.entries(fields).flat());
  }

  private addSources(key: string, found: Source[]): Promise<void> {
    return this.add(key, {
      type: 'sources',
      sources: JSON.stringify({ sources: found }),
    });
  }

  private async addError(key: string): Promise<void> {
    await this.add(key, { type: 'error' }).catch((e: Error) =>
      this.logger.error(`Cannot write error to ${key}`, e),
    );
  }
}

/** Một event SSE: `event:` + `data:` + dòng trống */
function send(res: Response, event: string, data: string | undefined) {
  res.write(`event: ${event}\ndata: ${data ?? ''}\n\n`);
}

/** [f1, v1, f2, v2, ...] → {f1: v1, f2: v2} */
function toFields(flat: string[]): Record<string, string | undefined> {
  const fields: Record<string, string> = {};
  for (let i = 0; i + 1 < flat.length; i += 2) fields[flat[i]] = flat[i + 1];
  return fields;
}

/** Tách body stream của LLM thành từng dòng (UTF-8, không cắt đôi ký tự giữa hai chunk) */
async function* readLines(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      yield buffer.slice(0, newline).replace(/\r$/, '');
      buffer = buffer.slice(newline + 1);
    }
  }
  buffer += decoder.decode();
  if (buffer !== '') yield buffer;
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max) + '…';
}

function toolError(message: string): string {
  return JSON.stringify({ error: message });
}

function webSearchPrompt(): string {
  const today = new Date().toISOString().slice(0, 10);
  return (
    `You have a web_search tool. Today is ${today} (UTC).\n` +
    'Use it when the question needs recent, time-sensitive or specific factual information you are not sure about; ' +
    "otherwise answer directly. Answer in the language of the user's question.\n" +
    'Citations are required: every search result has a numeric id, and every sentence that uses ' +
    'a search result must end with the id(s) in square brackets, for example: ' +
    '"Giá vàng thế giới hôm nay là 3 856 USD/ounce, giảm 0,3 % [1][3]." ' +
    'Do not write URLs, markdown links or a list of sources; the app turns the ids into links.'
  );
}

/** Thường đã xong từ lâu (đặt tên nhanh hơn trả lời); chờ tối đa vài giây để không giữ done quá lâu */
async function awaitTitle(
  title: Promise<string | null> | null,
): Promise<string | null> {
  if (!title) return null;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), TITLE_WAIT_MS);
  });
  try {
    return await Promise.race([title, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
