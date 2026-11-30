import {
  AppError,
  ErrorCode,
  type AccountMetrics,
  type AdminAdjustBalanceInput,
  type AdminUpdateUserInput,
  type AdminUserSummary,
  type ApiClient,
  type AuditLogEntry,
  type AuthSessionResponse,
  type AuthTokens,
  type Candle,
  type CandleQuery,
  type ChangePasswordInput,
  type ClosePositionInput,
  type CreateDepositInput,
  type CreateInstrumentInput,
  type CreateQuoteModifierInput,
  type CreateWithdrawalInput,
  type DevOutboxMessage,
  type EngineTransport,
  type Execution,
  type Instrument,
  type LedgerEntry,
  type LoginInput,
  type ModifierScope,
  type ModifierStatus,
  type Order,
  type OrderStatus,
  type PasswordResetConfirmInput,
  type PasswordResetRequestInput,
  type PaymentStatus,
  type PaymentStubSession,
  type PaymentTransaction,
  type PlaceOrderInput,
  type PositionStatus,
  type PositionWithPnl,
  type QuoteModifier,
  type QuoteTick,
  type RealtimeStatus,
  type RealtimeStream,
  type RefreshTokenInput,
  type RegisterInput,
  type ReviewWithdrawalInput,
  type SerializedAppError,
  type Timeframe,
  type TwoFactorDisableInput,
  type TwoFactorEnableInput,
  type TwoFactorSetupResponse,
  type UpdateInstrumentInput,
  type UpdatePositionSlTpInput,
  type UpdateProfileInput,
  type UpdateQuoteModifierInput,
  type UserProfile,
  type VerifyTwoFactorInput,
  type WithdrawalQueueItem,
  type WsClientMessage,
  type WsServerMessage,
} from '@tt/shared';

export const REMOTE_TOKENS_STORAGE_KEY = 'tt_remote_tokens_v1';
export const API_BASE_OVERRIDE_KEY = 'tt_api_base_override';

function getSafeStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function readStoredRemoteTokens(): AuthTokens | null {
  const storage = getSafeStorage();
  if (!storage) return null;
  const raw = storage.getItem(REMOTE_TOKENS_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AuthTokens>;
    if (typeof parsed.accessToken === 'string' && typeof parsed.refreshToken === 'string') {
      return {
        accessToken: parsed.accessToken,
        refreshToken: parsed.refreshToken,
        expiresInSec: typeof parsed.expiresInSec === 'number' ? parsed.expiresInSec : 900,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function writeStoredRemoteTokens(tokens: AuthTokens | null): void {
  const storage = getSafeStorage();
  if (!storage) return;
  if (!tokens) {
    storage.removeItem(REMOTE_TOKENS_STORAGE_KEY);
    return;
  }
  storage.setItem(REMOTE_TOKENS_STORAGE_KEY, JSON.stringify(tokens));
}

export function readApiBaseOverride(): string {
  const storage = getSafeStorage();
  if (!storage) return '';
  return (storage.getItem(API_BASE_OVERRIDE_KEY) ?? '').trim().replace(/\/+$/, '');
}

export function buildWsUrl(apiBase: string, token: string): string {
  const encodedToken = encodeURIComponent(token);
  if (apiBase) {
    const baseHref = typeof window !== 'undefined' ? window.location.href : 'http://127.0.0.1/';
    const url = new URL(apiBase, baseHref);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const basePath = url.pathname.replace(/\/+$/, '');
    url.pathname = `${basePath}/ws`;
    url.search = `?token=${encodedToken}`;
    return url.toString();
  }
  const protocol = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = typeof window !== 'undefined' ? window.location.host : '';
  return `${protocol}//${host}/ws?token=${encodedToken}`;
}

function buildQueryString(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val !== undefined && val !== '') {
      search.set(key, String(val));
    }
  }
  const str = search.toString();
  return str ? `?${str}` : '';
}

class RemoteRealtimeStream implements RealtimeStream {
  private ws: WebSocket | null = null;
  private status: RealtimeStatus = 'disconnected';
  private readonly handlers = new Set<(message: WsServerMessage) => void>();
  private readonly statusHandlers = new Set<(status: RealtimeStatus) => void>();
  private readonly subscribedQuotes = new Set<string>();
  private subscribedCandle: { symbol: string; timeframe: Timeframe } | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private manualDisconnect = false;
  private reconnectAttempt = 0;
  private activeToken: string | undefined;
  private readonly getApiBase: () => string;
  private readonly ensureFreshToken: () => Promise<string | null>;

  constructor(getApiBase: () => string, ensureFreshToken: () => Promise<string | null>) {
    this.getApiBase = getApiBase;
    this.ensureFreshToken = ensureFreshToken;
  }

  private setStatus(next: RealtimeStatus): void {
    if (this.status === next) return;
    this.status = next;
    for (const handler of this.statusHandlers) {
      handler(next);
    }
  }

  getStatus(): RealtimeStatus {
    return this.status;
  }

  onStatusChange(handler: (status: RealtimeStatus) => void): () => void {
    this.statusHandlers.add(handler);
    return () => {
      this.statusHandlers.delete(handler);
    };
  }

  subscribe(handler: (message: WsServerMessage) => void): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  async connect(token?: string): Promise<void> {
    this.manualDisconnect = false;
    const stored = readStoredRemoteTokens();
    const resolvedToken = token ?? stored?.accessToken;
    if (!resolvedToken) {
      this.setStatus('disconnected');
      return;
    }
    this.activeToken = resolvedToken;
    this.clearTimers();

    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onclose = null;
        this.ws.onerror = null;
        this.ws.onmessage = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    this.setStatus('connecting');

    await new Promise<void>((resolve) => {
      const wsUrl = buildWsUrl(this.getApiBase(), resolvedToken);
      const socket = new WebSocket(wsUrl);
      this.ws = socket;
      let settled = false;
      const finish = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      socket.onopen = () => {
        if (this.ws !== socket) return;
        this.reconnectAttempt = 0;
        this.setStatus('connected');
        if (this.subscribedQuotes.size > 0) {
          this.sendRaw({ type: 'subscribe_quotes', symbols: Array.from(this.subscribedQuotes) });
        }
        if (this.subscribedCandle) {
          this.sendRaw({
            type: 'subscribe_candles',
            symbol: this.subscribedCandle.symbol,
            timeframe: this.subscribedCandle.timeframe,
          });
        }
        this.pingTimer = setInterval(() => {
          this.sendRaw({ type: 'ping', timestamp: Date.now() });
        }, 20_000);
        finish();
      };

      socket.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as WsServerMessage;
          for (const handler of this.handlers) {
            handler(parsed);
          }
        } catch {
          // ignore malformed frames
        }
      };

      socket.onerror = () => {
        finish();
      };

      socket.onclose = (ev) => {
        if (this.ws !== socket) return;
        this.ws = null;
        this.clearTimers();
        this.setStatus('disconnected');
        finish();
        if (!this.manualDisconnect) {
          this.scheduleReconnect(ev.code === 4001 || ev.code === 1008);
        }
      };
    });
  }

  private scheduleReconnect(tryRefreshToken: boolean): void {
    if (this.manualDisconnect || this.reconnectTimer !== null) return;
    const delay = Math.min(10_000, 500 * 2 ** this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.manualDisconnect) return;
      void (async () => {
        let nextToken = this.activeToken;
        if (tryRefreshToken) {
          const refreshed = await this.ensureFreshToken();
          if (!refreshed) return;
          nextToken = refreshed;
        }
        if (nextToken) {
          await this.connect(nextToken);
        }
      })();
    }, delay);
  }

  private sendRaw(message: WsClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    }
  }

  send(message: WsClientMessage): void {
    if (message.type === 'subscribe_quotes') {
      for (const s of message.symbols) this.subscribedQuotes.add(s);
    } else if (message.type === 'unsubscribe_quotes') {
      for (const s of message.symbols) this.subscribedQuotes.delete(s);
    } else if (message.type === 'subscribe_candles') {
      this.subscribedCandle = { symbol: message.symbol, timeframe: message.timeframe };
    } else if (message.type === 'unsubscribe_candles') {
      if (
        this.subscribedCandle?.symbol === message.symbol &&
        this.subscribedCandle?.timeframe === message.timeframe
      ) {
        this.subscribedCandle = null;
      }
    }
    this.sendRaw(message);
  }

  disconnect(): void {
    this.manualDisconnect = true;
    this.clearTimers();
    this.subscribedQuotes.clear();
    this.subscribedCandle = null;
    this.activeToken = undefined;
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onclose = null;
        this.ws.onerror = null;
        this.ws.onmessage = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.setStatus('disconnected');
  }
}

export class RemoteEngineAdapter implements EngineTransport {
  readonly mode = 'api' as const;
  readonly api: ApiClient;
  readonly realtime: RealtimeStream;
  private tokens: AuthTokens | null;
  private readonly apiBaseOverride: string;
  private refreshInFlight: Promise<string | null> | null = null;
  private onAuthExpired?: () => void;

  constructor(options?: { apiBaseOverride?: string; onAuthExpired?: () => void }) {
    this.apiBaseOverride = (options?.apiBaseOverride ?? readApiBaseOverride()).trim().replace(/\/+$/, '');
    this.onAuthExpired = options?.onAuthExpired;
    this.tokens = readStoredRemoteTokens();
    const stream = new RemoteRealtimeStream(
      () => this.apiBaseOverride,
      () => this.refreshAccessTokenSafely(),
    );
    this.realtime = stream;
    this.api = this.createApiClient();
  }

  setOnAuthExpired(handler: (() => void) | undefined): void {
    this.onAuthExpired = handler;
  }

  private setTokens(tokens: AuthTokens | null): void {
    this.tokens = tokens;
    writeStoredRemoteTokens(tokens);
  }

  private url(path: string): string {
    return this.apiBaseOverride ? `${this.apiBaseOverride}${path}` : path;
  }

  private async refreshAccessTokenSafely(): Promise<string | null> {
    if (!this.tokens?.refreshToken) return null;
    if (this.refreshInFlight) return this.refreshInFlight;
    this.refreshInFlight = (async () => {
      try {
        const res = await fetch(this.url('/api/v1/auth/refresh'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: this.tokens!.refreshToken }),
        });
        if (!res.ok) {
          this.setTokens(null);
          this.onAuthExpired?.();
          return null;
        }
        const next = (await res.json()) as AuthTokens;
        this.setTokens(next);
        return next.accessToken;
      } catch {
        this.setTokens(null);
        this.onAuthExpired?.();
        return null;
      } finally {
        this.refreshInFlight = null;
      }
    })();
    return this.refreshInFlight;
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    options?: { skipAuth?: boolean; skipAuthRetry?: boolean },
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (!options?.skipAuth && this.tokens?.accessToken) {
      headers['Authorization'] = `Bearer ${this.tokens.accessToken}`;
    }

    const res = await fetch(this.url(path), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (res.status === 401 && !options?.skipAuth && !options?.skipAuthRetry && this.tokens?.refreshToken) {
      const refreshed = await this.refreshAccessTokenSafely();
      if (refreshed) {
        return this.request<T>(method, path, body, { ...options, skipAuthRetry: true });
      }
    }

    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }

    if (!res.ok) {
      const errObj = parsed as Partial<SerializedAppError> | { message?: string } | null;
      if (errObj && 'error' in errObj && errObj.error && errObj.error.code && errObj.error.message) {
        throw new AppError(errObj.error.code, errObj.error.message, res.status, errObj.error.details);
      }
      const fallbackMsg =
        errObj && 'message' in errObj && typeof errObj.message === 'string'
          ? errObj.message
          : res.statusText || 'Ошибка запроса к серверу';
      throw new AppError(ErrorCode.INTERNAL_ERROR, fallbackMsg, res.status);
    }

    return parsed as T;
  }

  private createApiClient(): ApiClient {
    return {
      register: async (input: RegisterInput) => {
        const res = await this.request<AuthSessionResponse>('POST', '/api/v1/auth/register', input, {
          skipAuth: true,
        });
        if (!res.requiresTwoFactor) {
          this.setTokens(res.tokens);
        }
        return res;
      },
      login: async (input: LoginInput) => {
        const res = await this.request<AuthSessionResponse>('POST', '/api/v1/auth/login', input, {
          skipAuth: true,
        });
        if (!res.requiresTwoFactor) {
          this.setTokens(res.tokens);
        }
        return res;
      },
      verifyTwoFactor: async (input: VerifyTwoFactorInput) => {
        const res = await this.request<AuthSessionResponse>('POST', '/api/v1/auth/2fa/verify', input, {
          skipAuth: true,
        });
        if (!res.requiresTwoFactor) {
          this.setTokens(res.tokens);
        }
        return res;
      },
      setupTwoFactor: () => this.request<TwoFactorSetupResponse>('POST', '/api/v1/auth/2fa/setup', {}),
      enableTwoFactor: (input: TwoFactorEnableInput) =>
        this.request<{ totpEnabled: boolean }>('POST', '/api/v1/auth/2fa/enable', input),
      disableTwoFactor: (input: TwoFactorDisableInput) =>
        this.request<{ totpEnabled: boolean }>('POST', '/api/v1/auth/2fa/disable', input),
      refresh: async (input: RefreshTokenInput) => {
        const tokens = await this.request<AuthTokens>('POST', '/api/v1/auth/refresh', input, {
          skipAuth: true,
          skipAuthRetry: true,
        });
        this.setTokens(tokens);
        return tokens;
      },
      logout: async () => {
        try {
          if (this.tokens?.accessToken || this.tokens?.refreshToken) {
            await this.request<{ ok: boolean }>(
              'POST',
              '/api/v1/auth/logout',
              this.tokens?.refreshToken ? { refreshToken: this.tokens.refreshToken } : {},
              { skipAuthRetry: true },
            );
          }
        } finally {
          this.setTokens(null);
          this.realtime.disconnect();
        }
      },
      requestPasswordReset: (input: PasswordResetRequestInput) =>
        this.request<{ ok: boolean }>('POST', '/api/v1/auth/password-reset/request', input, { skipAuth: true }),
      confirmPasswordReset: (input: PasswordResetConfirmInput) =>
        this.request<{ ok: boolean }>('POST', '/api/v1/auth/password-reset/confirm', input, { skipAuth: true }),
      getDevOutbox: async () => {
        const res = await this.request<{ messages: DevOutboxMessage[] }>('GET', '/api/v1/dev/outbox');
        return res.messages;
      },
      getMe: async () => {
        const res = await this.request<{ user: UserProfile }>('GET', '/api/v1/auth/me');
        return res.user;
      },
      updateProfile: async (input: UpdateProfileInput) => {
        const res = await this.request<{ user: UserProfile }>('PATCH', '/api/v1/profile', input);
        return res.user;
      },
      changePassword: (input: ChangePasswordInput) =>
        this.request<{ ok: boolean }>('POST', '/api/v1/profile/change-password', input),

      listInstruments: async () => {
        const res = await this.request<{ instruments: Instrument[] }>('GET', '/api/v1/market/instruments');
        return res.instruments;
      },
      getInstrument: async (symbol: string) => {
        const res = await this.request<{ instrument: Instrument }>(
          'GET',
          `/api/v1/market/instruments/${encodeURIComponent(symbol)}`,
        );
        return res.instrument;
      },
      listQuotes: async (symbols?: string[]) => {
        const qs = symbols && symbols.length > 0 ? `?symbols=${encodeURIComponent(symbols.join(','))}` : '';
        const res = await this.request<{ quotes: QuoteTick[] }>('GET', `/api/v1/market/quotes${qs}`);
        return res.quotes;
      },
      getCandles: async (query: CandleQuery) => {
        const qs = buildQueryString({
          timeframe: query.timeframe,
          limit: query.limit,
          from: query.from,
          to: query.to,
        });
        const res = await this.request<{ candles: Candle[] }>(
          'GET',
          `/api/v1/market/candles/${encodeURIComponent(query.symbol)}${qs}`,
        );
        return res.candles;
      },

      getAccountMetrics: async () => {
        const res = await this.request<{ metrics: AccountMetrics }>('GET', '/api/v1/trading/metrics');
        return res.metrics;
      },
      listOrders: async (filter?: { status?: OrderStatus; symbol?: string; limit?: number }) => {
        const qs = buildQueryString({
          status: filter?.status,
          symbol: filter?.symbol,
          limit: filter?.limit,
        });
        const res = await this.request<{ orders: Order[] }>('GET', `/api/v1/trading/orders${qs}`);
        return res.orders;
      },
      placeOrder: (input: PlaceOrderInput) =>
        this.request<{ order: Order; position?: PositionWithPnl | null }>('POST', '/api/v1/trading/orders', input),
      cancelOrder: async (orderId: string) => {
        const res = await this.request<{ order: Order }>(
          'DELETE',
          `/api/v1/trading/orders/${encodeURIComponent(orderId)}`,
        );
        return res.order;
      },
      listPositions: async (filter?: { status?: PositionStatus; symbol?: string; limit?: number }) => {
        const qs = buildQueryString({
          status: filter?.status,
          symbol: filter?.symbol,
          limit: filter?.limit,
        });
        const res = await this.request<{ positions: PositionWithPnl[] }>('GET', `/api/v1/trading/positions${qs}`);
        return res.positions;
      },
      updatePositionSlTp: async (positionId: string, input: UpdatePositionSlTpInput) => {
        const res = await this.request<{ position: PositionWithPnl }>(
          'PATCH',
          `/api/v1/trading/positions/${encodeURIComponent(positionId)}`,
          input,
        );
        return res.position;
      },
      closePosition: (positionId: string, input?: ClosePositionInput) =>
        this.request<{ position: PositionWithPnl; execution: Execution }>(
          'POST',
          `/api/v1/trading/positions/${encodeURIComponent(positionId)}/close`,
          input ?? {},
        ),
      listExecutions: async (filter?: { symbol?: string; limit?: number }) => {
        const qs = buildQueryString({
          symbol: filter?.symbol,
          limit: filter?.limit,
        });
        const res = await this.request<{ executions: Execution[] }>('GET', `/api/v1/trading/executions${qs}`);
        return res.executions;
      },

      listTransactions: async (filter?: { status?: PaymentStatus; limit?: number }) => {
        const qs = buildQueryString({
          status: filter?.status,
          limit: filter?.limit,
        });
        const res = await this.request<{ transactions: PaymentTransaction[] }>('GET', `/api/v1/wallet/transactions${qs}`);
        return res.transactions;
      },
      listLedger: async (filter?: { limit?: number }) => {
        const qs = buildQueryString({ limit: filter?.limit });
        const res = await this.request<{ ledger: LedgerEntry[] }>('GET', `/api/v1/wallet/ledger${qs}`);
        return res.ledger;
      },
      createDeposit: (input: CreateDepositInput) =>
        this.request<{ transaction: PaymentTransaction; session: PaymentStubSession }>(
          'POST',
          '/api/v1/wallet/deposits',
          input,
        ),
      createWithdrawal: async (input: CreateWithdrawalInput) => {
        const res = await this.request<{ transaction: PaymentTransaction }>('POST', '/api/v1/wallet/withdrawals', input);
        return res.transaction;
      },
      getPaymentStubSession: async (sessionId: string) => {
        const res = await this.request<{ session: PaymentStubSession }>(
          'GET',
          `/api/v1/payment-stub/sessions/${encodeURIComponent(sessionId)}`,
        );
        return res.session;
      },
      completePaymentStubSession: async (sessionId: string, outcome: 'succeed' | 'fail' | 'cancel') => {
        const res = await this.request<{ transaction: PaymentTransaction }>(
          'POST',
          `/api/v1/payment-stub/sessions/${encodeURIComponent(sessionId)}/complete`,
          { outcome },
        );
        return res.transaction;
      },

      listUsers: async (filter?: { query?: string; limit?: number }) => {
        const qs = buildQueryString({ query: filter?.query, limit: filter?.limit });
        const res = await this.request<{ users: AdminUserSummary[] }>('GET', `/api/v1/admin/users${qs}`);
        return res.users;
      },
      updateUser: async (userId: string, input: AdminUpdateUserInput) => {
        const res = await this.request<{ user: AdminUserSummary }>(
          'PATCH',
          `/api/v1/admin/users/${encodeURIComponent(userId)}`,
          input,
        );
        return res.user;
      },
      adjustUserBalance: async (userId: string, input: AdminAdjustBalanceInput) => {
        const res = await this.request<{ user: AdminUserSummary }>(
          'POST',
          `/api/v1/admin/users/${encodeURIComponent(userId)}/adjust-balance`,
          input,
        );
        return res.user;
      },
      createInstrument: async (input: CreateInstrumentInput) => {
        const res = await this.request<{ instrument: Instrument }>('POST', '/api/v1/admin/instruments', input);
        return res.instrument;
      },
      updateInstrument: async (symbol: string, input: UpdateInstrumentInput) => {
        const res = await this.request<{ instrument: Instrument }>(
          'PATCH',
          `/api/v1/admin/instruments/${encodeURIComponent(symbol)}`,
          input,
        );
        return res.instrument;
      },
      deleteInstrument: (symbol: string) =>
        this.request<{ deleted: boolean }>(
          'DELETE',
          `/api/v1/admin/instruments/${encodeURIComponent(symbol)}`,
        ),
      listModifiers: async (filter?: { symbol?: string; scope?: ModifierScope; status?: ModifierStatus }) => {
        const qs = buildQueryString({
          symbol: filter?.symbol,
          scope: filter?.scope,
          status: filter?.status,
        });
        const res = await this.request<{ modifiers: QuoteModifier[] }>('GET', `/api/v1/admin/modifiers${qs}`);
        return res.modifiers;
      },
      createModifier: async (input: CreateQuoteModifierInput) => {
        const res = await this.request<{ modifier: QuoteModifier }>('POST', '/api/v1/admin/modifiers', input);
        return res.modifier;
      },
      updateModifier: async (modifierId: string, input: UpdateQuoteModifierInput) => {
        const res = await this.request<{ modifier: QuoteModifier }>(
          'PATCH',
          `/api/v1/admin/modifiers/${encodeURIComponent(modifierId)}`,
          input,
        );
        return res.modifier;
      },
      deleteModifier: (modifierId: string) =>
        this.request<{ deleted: boolean }>(
          'DELETE',
          `/api/v1/admin/modifiers/${encodeURIComponent(modifierId)}`,
        ),
      listWithdrawals: async (filter?: { status?: PaymentStatus }) => {
        const qs = buildQueryString({ status: filter?.status });
        const res = await this.request<{ withdrawals: WithdrawalQueueItem[] }>('GET', `/api/v1/admin/withdrawals${qs}`);
        return res.withdrawals;
      },
      reviewWithdrawal: async (paymentId: string, input: ReviewWithdrawalInput) => {
        const res = await this.request<{ transaction: PaymentTransaction }>(
          'POST',
          `/api/v1/admin/withdrawals/${encodeURIComponent(paymentId)}/review`,
          input,
        );
        return res.transaction;
      },
      listAuditLogs: async (filter?: { actorUserId?: string; targetType?: string; limit?: number }) => {
        const qs = buildQueryString({
          actorUserId: filter?.actorUserId,
          targetType: filter?.targetType,
          limit: filter?.limit,
        });
        const res = await this.request<{ logs: AuditLogEntry[] }>('GET', `/api/v1/admin/audit-logs${qs}`);
        return res.logs;
      },
    };
  }

  dispose(): void {
    this.realtime.disconnect();
  }
}
