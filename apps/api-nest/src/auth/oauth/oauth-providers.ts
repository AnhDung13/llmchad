import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Thông tin cần từ provider, đã quy về cùng một dạng cho Google và GitHub */
export interface ProviderProfile {
  providerUserId: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string | null;
}

interface ProviderConfig {
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
  clientId: string;
  clientSecret: string;
  /** Đổi access token của provider lấy profile; null nếu provider không trả id */
  fetchProfile(accessToken: string): Promise<ProviderProfile | null>;
}

// GitHub/Google treo thì không giữ request đăng nhập mãi
const TIMEOUT_MS = 5000;

async function getJson<T>(url: string, accessToken: string): Promise<T> {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/vnd.github+json, application/json',
      // API của GitHub từ chối request không có User-Agent
      'User-Agent': 'llmchad',
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  return (await res.json()) as T;
}

/** Google đi luồng OpenID Connect: các claim chuẩn sub, email, email_verified, name */
async function googleProfile(
  accessToken: string,
): Promise<ProviderProfile | null> {
  const info = await getJson<{
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
  }>('https://openidconnect.googleapis.com/v1/userinfo', accessToken);
  if (!info.sub) return null;
  return {
    providerUserId: info.sub,
    email: info.email ?? null,
    emailVerified: info.email_verified === true,
    displayName: info.name ?? null,
  };
}

/**
 * GitHub: id là số. `email` của /user có thể null hoặc chưa xác minh, nên luôn lấy email vừa là email chính vừa đã
 * xác minh từ /user/emails (scope user:email), giống GitHubEmailEnricher.java.
 */
async function githubProfile(
  accessToken: string,
): Promise<ProviderProfile | null> {
  const user = await getJson<{
    id?: number;
    login?: string;
    name?: string | null;
  }>('https://api.github.com/user', accessToken);
  const emails = await getJson<
    { email: string; primary: boolean; verified: boolean }[]
  >('https://api.github.com/user/emails', accessToken);
  const email =
    emails.find((e) => e.primary === true && e.verified === true)?.email ??
    null;
  // id null mà String() thì thành "undefined" → mọi lần thiếu id bị gộp vào cùng một user
  if (user.id === undefined || user.id === null) return null;
  return {
    providerUserId: String(user.id),
    email,
    emailVerified: email !== null,
    displayName: user.name?.trim() ? user.name : (user.login ?? null),
  };
}

/** Google và GitHub, cấu hình giống spring.security.oauth2.client.registration.* */
@Injectable()
export class OAuthProviders {
  private readonly providers: Record<string, ProviderConfig>;

  constructor(config: ConfigService) {
    this.providers = {
      google: {
        authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
        tokenUrl: 'https://oauth2.googleapis.com/token',
        scope: 'openid profile email',
        clientId: config.get('GOOGLE_CLIENT_ID') ?? '',
        clientSecret: config.get('GOOGLE_CLIENT_SECRET') ?? '',
        fetchProfile: googleProfile,
      },
      github: {
        authorizeUrl: 'https://github.com/login/oauth/authorize',
        tokenUrl: 'https://github.com/login/oauth/access_token',
        scope: 'read:user user:email',
        clientId: config.get('GITHUB_CLIENT_ID') ?? '',
        clientSecret: config.get('GITHUB_CLIENT_SECRET') ?? '',
        fetchProfile: githubProfile,
      },
    };
  }

  /** null nếu provider lạ hoặc chưa đặt client id */
  private get(provider: string): ProviderConfig | null {
    const p = Object.hasOwn(this.providers, provider)
      ? this.providers[provider]
      : undefined;
    return p?.clientId ? p : null;
  }

  isSupported(provider: string): boolean {
    return this.get(provider) !== null;
  }

  authorizationUrl(
    provider: string,
    redirectUri: string,
    state: string,
  ): string {
    const p = this.get(provider)!;
    const url = new URL(p.authorizeUrl);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: p.clientId,
      scope: p.scope,
      state,
      redirect_uri: redirectUri,
    }).toString();
    return url.toString();
  }

  /** Đổi `code` provider gửi về lấy access token, rồi lấy profile */
  async exchange(
    provider: string,
    code: string,
    redirectUri: string,
  ): Promise<ProviderProfile | null> {
    const p = this.get(provider)!;
    const res = await fetch(p.tokenUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
        client_id: p.clientId,
        client_secret: p.clientSecret,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json()) as {
      access_token?: string;
      error?: string;
    };
    // GitHub trả 200 kèm `error` khi code sai/hết hạn
    if (!res.ok || !body.access_token) {
      throw new Error(
        `${provider} token exchange failed: ${res.status} ${body.error ?? ''}`,
      );
    }
    return p.fetchProfile(body.access_token);
  }
}
