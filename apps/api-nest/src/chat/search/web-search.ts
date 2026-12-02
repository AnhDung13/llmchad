import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Một kết quả web search. `content` là đoạn trích, chỉ gửi cho model, không lưu DB */
export interface SearchResult {
  title: string;
  url: string;
  content: string;
}

/** Một nguồn tìm kiếm web mà model dùng qua tool web_search */
export interface WebSearchProvider {
  /** Giá trị `searchProvider` trong request, ví dụ "tavily" */
  readonly id: string;
  /** false khi chưa đặt API key: không hiện cho người dùng chọn */
  readonly enabled: boolean;
  /** Ném lỗi khi provider lỗi hoặc quá thời gian chờ */
  search(query: string): Promise<SearchResult[]>;
}

const MAX_RESULTS = 5;
// Spring: connect 5 giây + read 20 giây
const TIMEOUT_MS = 25_000;

type Item = Record<string, unknown>;
const text = (v: unknown) => (typeof v === 'string' ? v : '');

async function readResults(res: Response): Promise<Item[]> {
  if (!res.ok) throw new Error(`Search returned ${res.status}`);
  const body = (await res.json()) as { results?: unknown } | null;
  return Array.isArray(body?.results) ? (body.results as Item[]) : [];
}

/** Tavily: POST /search, header Authorization: Bearer <key> */
@Injectable()
export class TavilyClient implements WebSearchProvider {
  readonly id = 'tavily';
  readonly enabled: boolean;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(config: ConfigService) {
    this.apiKey = config.get<string>('TAVILY_API_KEY')?.trim() ?? '';
    this.enabled = this.apiKey !== '';
    // Như app.tavily.base-url của Spring; đổi được để test với server giả
    this.baseUrl = config.get('TAVILY_BASE_URL') || 'https://api.tavily.com';
  }

  async search(query: string): Promise<SearchResult[]> {
    const res = await fetch(`${this.baseUrl}/search`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query, max_results: MAX_RESULTS }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return (await readResults(res))
      .filter((r) => text(r.url).trim() !== '')
      .map((r) => ({
        title: text(r.title),
        url: text(r.url),
        content: text(r.content),
      }));
  }
}

/** TinyFish (https://docs.tinyfish.ai/search-api/reference): GET ?query=..., key ở header X-API-Key */
@Injectable()
export class TinyFishClient implements WebSearchProvider {
  readonly id = 'tinyfish';
  readonly enabled: boolean;
  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(config: ConfigService) {
    this.apiKey = config.get<string>('TINY_FISH_API_KEY')?.trim() ?? '';
    this.enabled = this.apiKey !== '';
    this.baseUrl =
      config.get('TINY_FISH_BASE_URL') || 'https://api.search.tinyfish.ai';
  }

  async search(query: string): Promise<SearchResult[]> {
    const url = new URL(this.baseUrl);
    url.searchParams.set('query', query);
    const res = await fetch(url, {
      headers: { 'X-API-Key': this.apiKey },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // TinyFish không có tham số giới hạn số kết quả (mỗi trang ~10), nên tự cắt
    return (await readResults(res))
      .filter((r) => text(r.url).trim() !== '')
      .slice(0, MAX_RESULTS)
      .map((r) => ({
        title: text(r.title),
        url: text(r.url),
        content: text(r.snippet),
      }));
  }
}

/** Tập các provider đã có API key */
@Injectable()
export class WebSearchProviders {
  private readonly enabled: WebSearchProvider[];

  constructor(tavily: TavilyClient, tinyFish: TinyFishClient) {
    this.enabled = [tavily, tinyFish].filter((p) => p.enabled);
  }

  /** Provider theo id; null nếu id trống, không tồn tại hoặc chưa có key (coi như tắt web search) */
  find(id: string | null | undefined): WebSearchProvider | null {
    if (!id) return null;
    return this.enabled.find((p) => p.id === id) ?? null;
  }

  enabledIds(): string[] {
    return this.enabled.map((p) => p.id);
  }
}
