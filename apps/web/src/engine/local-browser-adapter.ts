import {
  AppError,
  CandleAggregator,
  DEMO_ACCOUNTS,
  ErrorCode,
  SEED_INSTRUMENTS,
  TIMEFRAMES,
  adminAdjustBalanceSchema,
  adminUpdateUserSchema,
  buildOtpauthUri,
  changePasswordSchema,
  computeAccountMetrics,
  computeBaseToUsdAtOpen,
  computeCommissionUsd,
  computeGrossPnlUsd,
  computeMarginCents,
  computeMarginUsd,
  createDepositSchema,
  createInstrumentSchema,
  createNormalGenerator,
  createQuoteModifierSchema,
  createWithdrawalSchema,
  generateHistoricalCandles,
  generateQrSvg,
  generateTotpSecret,
  getPendingOrderFillPrice,
  hashStringToSeed,
  loginSchema,
  mulberry32,
  placeOrderSchema,
  registerSchema,
  resolveEffectiveQuote,
  reviewWithdrawalSchema,
  round2,
  roundToDigits,
  selectStopOutPosition,
  shouldTriggerPendingOrder,
  shouldTriggerSlTp,
  stepSyntheticPrice,
  toCents,
  updateInstrumentSchema,
  updatePositionSlTpSchema,
  updateProfileSchema,
  updateQuoteModifierSchema,
  userScope,
  validateOrderPlacement,
  validateSlTp,
  verifyTotpCode,
  type AccountMetrics,
  type AdminAdjustBalanceInput,
  type AdminUpdateUserInput,
  type AdminUserSummary,
  type ApiClient,
  type AuditLogEntry,
  type AuthSessionResponse,
  type AuthTokens,
  type BaseTick,
  type Candle,
  type CandleQuery,
  type ChangePasswordInput,
  type ClosePositionInput,
  type CloseReason,
  type CreateDepositInput,
  type CreateInstrumentInput,
  type CreateQuoteModifierInput,
  type CreateWithdrawalInput,
  type DevOutboxMessage,
  type EngineTransport,
  type Execution,
  type Instrument,
  type LedgerEntry,
  type LedgerEntryType,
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
  type PaymentWebhookEvent,
  type PlaceOrderInput,
  type Position,
  type PositionStatus,
  type PositionWithPnl,
  type QuoteModifier,
  type QuoteTick,
  type RealtimeStatus,
  type RealtimeStream,
  type RefreshTokenInput,
  type RegisterInput,
  type ReviewWithdrawalInput,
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

export const DEMO_STATE_STORAGE_KEY = 'tt_demo_state_v1';
const MAX_BARS_PER_SERIES = 400;
const INITIAL_SEED_BARS = 220;
const TICK_INTERVAL_MS = 500;
const TICK_PERSIST_THROTTLE_MS = 2000;
const DEMO_WEBHOOK_SECRET = 'tt-demo-local-webhook-hmac-secret-v1';

interface StoredUser extends UserProfile {
  password: string;
  totpSecret: string | null;
  pendingTotpSecret: string | null;
} 

interface PasswordResetTokenRecord {
  token: string;
  userId: string;
  email: string;
  expiresAt: number;
  used: boolean;
}

interface TwoFactorChallengeRecord {
  challengeToken: string;
  userId: string;
  expiresAt: number;
}

interface PersistedDemoState {
  version: 1;
  users: StoredUser[];
  activeUserId: string | null;
  activeTokens: AuthTokens | null;
  instruments: Instrument[];
  basePrices: Record<string, number>;
  orders: Order[];
  positions: Position[];
  executions: Execution[];
  modifiers: QuoteModifier[];
  transactions: PaymentTransaction[];
  paymentSessions: PaymentStubSession[];
  ledger: LedgerEntry[];
  auditLogs: AuditLogEntry[];
  devOutbox: DevOutboxMessage[];
  passwordResetTokens: PasswordResetTokenRecord[];
  candles: Record<string, Candle[]>;
}

function makeId(prefix: string): string {
  const raw =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${raw}`;
}

function toPublicUser(u: StoredUser): UserProfile {
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    role: u.role,
    status: u.status,
    totpEnabled: u.totpEnabled,
    balanceCents: u.balanceCents,
    frozenBalanceCents: u.frozenBalanceCents,
    leverage: u.leverage,
    marginCallLevelPct: u.marginCallLevelPct,
    stopOutLevelPct: u.stopOutLevelPct,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function signHmacSha256(secret: string, payload: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  const enc = new TextEncoder();
  if (subtle) {
    const key = await subtle.importKey(
      'raw',
      enc.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const sig = await subtle.sign('HMAC', key, enc.encode(payload));
    return bytesToHex(new Uint8Array(sig));
  }
  return hashStringToSeed(`${secret}:${payload}`).toString(16).padStart(8, '0');
}

async function verifyHmacSha256(secret: string, payload: string, signatureHex: string): Promise<boolean> {
  const subtle = globalThis.crypto?.subtle;
  const enc = new TextEncoder();
  if (subtle) {
    const key = await subtle.importKey(
      'raw',
      enc.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const sigBytes = new Uint8Array(signatureHex.length / 2);
    for (let i = 0; i < sigBytes.length; i++) {
      sigBytes[i] = Number.parseInt(signatureHex.slice(i * 2, i * 2 + 2), 16);
    }
    return subtle.verify('HMAC', key, sigBytes, enc.encode(payload));
  }
  const expected = await signHmacSha256(secret, payload);
  return expected === signatureHex;
}

function sanitizeQuoteForUser(quote: QuoteTick, role: UserProfile['role']): QuoteTick {
  if (role === 'admin') return { ...quote };
  const copy: QuoteTick = { ...quote };
  delete copy.isManipulated;
  return copy;
}

class LocalRealtimeStream implements RealtimeStream {
  private status: RealtimeStatus = 'disconnected';
  private readonly handlers = new Set<(message: WsServerMessage) => void>();
  private readonly statusHandlers = new Set<(status: RealtimeStatus) => void>();
  readonly subscribedQuotes = new Set<string>();
  subscribedCandle: { symbol: string; timeframe: Timeframe } | null = null;
  private readonly onConnectHook: () => string | null;
  private readonly onInitialQuotesHook: (symbols: string[]) => QuoteTick[];

  constructor(
    onConnectHook: () => string | null,
    onInitialQuotesHook: (symbols: string[]) => QuoteTick[],
  ) {
    this.onConnectHook = onConnectHook;
    this.onInitialQuotesHook = onInitialQuotesHook;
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

  emit(message: WsServerMessage): void {
    for (const handler of this.handlers) {
      handler(message);
    }
  }

  async connect(_token?: string): Promise<void> {
    const userId = this.onConnectHook();
    if (!userId) {
      this.setStatus('disconnected');
      return;
    }
    this.setStatus('connected');
    this.emit({ type: 'connected', userId, serverTime: Date.now() });
    if (this.subscribedQuotes.size > 0) {
      this.emit({
        type: 'quotes_snapshot',
        quotes: this.onInitialQuotesHook(Array.from(this.subscribedQuotes)),
      });
    }
  }

  disconnect(): void {
    this.subscribedQuotes.clear();
    this.subscribedCandle = null;
    this.setStatus('disconnected');
  }

  send(message: WsClientMessage): void {
    switch (message.type) {
      case 'subscribe_quotes': {
        for (const s of message.symbols) this.subscribedQuotes.add(s);
        const quotes = this.onInitialQuotesHook(message.symbols);
        if (quotes.length > 0) {
          this.emit({ type: 'quotes_snapshot', quotes });
        }
        break;
      }
      case 'unsubscribe_quotes':
        for (const s of message.symbols) this.subscribedQuotes.delete(s);
        break;
      case 'subscribe_candles':
        this.subscribedCandle = { symbol: message.symbol, timeframe: message.timeframe };
        break;
      case 'unsubscribe_candles':
        if (
          this.subscribedCandle?.symbol === message.symbol &&
          this.subscribedCandle?.timeframe === message.timeframe
        ) {
          this.subscribedCandle = null;
        }
        break;
      case 'ping':
        this.emit({ type: 'pong', timestamp: message.timestamp ?? Date.now() });
        break;
    }
  }
}

export class LocalBrowserEngineAdapter implements EngineTransport {
  readonly mode = 'demo' as const;
  readonly api: ApiClient;
  readonly realtime: LocalRealtimeStream;

  private readonly storage: Storage | null;
  private state!: PersistedDemoState;
  private candleAggregator!: CandleAggregator;
  private normalGenerators = new Map<string, () => number>();
  private twoFactorChallenges = new Map<string, TwoFactorChallengeRecord>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private lastTickPersistAt = 0;
  private unloadHandler: (() => void) | null = null;

  constructor(options?: { storage?: Storage | null; autoStart?: boolean }) {
    this.storage = options?.storage !== undefined ? options.storage : this.detectBrowserStorage();
    this.realtime = new LocalRealtimeStream(
      () => this.state.activeUserId,
      (symbols) => this.getQuotesForActiveUser(symbols),
    );
    this.api = this.createApiClient();
    this.initFromStorageOrSeed();
    this.bindLifecycleFlush();
    if (options?.autoStart !== false) {
      this.startTickLoop();
    }
  }

  private detectBrowserStorage(): Storage | null {
    try {
      return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
      return null;
    }
  }

  private bindLifecycleFlush(): void {
    if (typeof window === 'undefined') return;
    this.unloadHandler = () => {
      this.persistStateNow();
    };
    window.addEventListener('pagehide', this.unloadHandler);
    window.addEventListener('beforeunload', this.unloadHandler);
  }

  private startTickLoop(): void {
    if (this.tickTimer !== null) return;
    this.tickTimer = setInterval(() => {
      this.stepMarket(Date.now());
    }, TICK_INTERVAL_MS);
  }

  dispose(): void {
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (typeof window !== 'undefined' && this.unloadHandler) {
      window.removeEventListener('pagehide', this.unloadHandler);
      window.removeEventListener('beforeunload', this.unloadHandler);
      this.unloadHandler = null;
    }
    this.persistStateNow();
    this.realtime.disconnect();
  }

  resetDemoData(): void {
    if (this.storage) {
      this.storage.removeItem(DEMO_STATE_STORAGE_KEY);
    }
    this.twoFactorChallenges.clear();
    this.normalGenerators.clear();
    this.seedFreshState();
    this.persistStateNow();
  }

  getBasePrice(symbol: string): number | null {
    const normalized = symbol.trim().toUpperCase();
    return this.state.basePrices[normalized] ?? null;
  }

  private getNormalGen(symbol: string): () => number {
    let gen = this.normalGenerators.get(symbol);
    if (!gen) {
      const rng = mulberry32(hashStringToSeed(`${symbol}:${Date.now()}`));
      gen = createNormalGenerator(rng);
      this.normalGenerators.set(symbol, gen);
    }
    return gen;
  }

  private initFromStorageOrSeed(): void {
    if (this.storage) {
      const raw = this.storage.getItem(DEMO_STATE_STORAGE_KEY);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as PersistedDemoState;
          if (parsed && parsed.version === 1 && Array.isArray(parsed.users) && Array.isArray(parsed.instruments)) {
            this.state = parsed;
            this.rebuildAggregatorFromState();
            return;
          }
        } catch {
          // fall through to fresh seed
        }
      }
    }
    this.seedFreshState();
    this.persistStateNow();
  }

  private seedFreshState(): void {
    const now = Date.now();
    const trader: StoredUser = {
      ...DEMO_ACCOUNTS.trader,
      status: 'active',
      totpEnabled: false,
      frozenBalanceCents: 0,
      createdAt: now,
      updatedAt: now,
      password: DEMO_ACCOUNTS.trader.password,
      totpSecret: null,
      pendingTotpSecret: null,
    };
    const admin: StoredUser = {
      ...DEMO_ACCOUNTS.admin,
      status: 'active',
      totpEnabled: false,
      frozenBalanceCents: 0,
      createdAt: now,
      updatedAt: now,
      password: DEMO_ACCOUNTS.admin.password,
      totpSecret: null,
      pendingTotpSecret: null,
    };

    const instruments = SEED_INSTRUMENTS.map((inst) => ({ ...inst, createdAt: now, updatedAt: now }));
    const basePrices: Record<string, number> = {};
    this.candleAggregator = new CandleAggregator({ maxBarsPerSeries: MAX_BARS_PER_SERIES });

    for (const inst of instruments) {
      basePrices[inst.symbol] = inst.baseSeedPrice;
      for (const tf of TIMEFRAMES) {
        const bars = generateHistoricalCandles(inst, tf, INITIAL_SEED_BARS, now, inst.baseSeedPrice);
        this.candleAggregator.seedCandles('global', inst.symbol, tf, bars);
      }
    }

    const ledger: LedgerEntry[] = [
      {
        id: makeId('led'),
        userId: trader.id,
        type: 'demo_seed',
        amountCents: trader.balanceCents,
        balanceAfterCents: trader.balanceCents,
        frozenAfterCents: 0,
        referenceId: null,
        description: 'Начальный демо-баланс',
        createdAt: now,
      },
      {
        id: makeId('led'),
        userId: admin.id,
        type: 'demo_seed',
        amountCents: admin.balanceCents,
        balanceAfterCents: admin.balanceCents,
        frozenAfterCents: 0,
        referenceId: null,
        description: 'Начальный демо-баланс администратора',
        createdAt: now,
      },
    ];

    this.state = {
      version: 1,
      users: [trader, admin],
      activeUserId: null,
      activeTokens: null,
      instruments,
      basePrices,
      orders: [],
      positions: [],
      executions: [],
      modifiers: [],
      transactions: [],
      paymentSessions: [],
      ledger,
      auditLogs: [],
      devOutbox: [],
      passwordResetTokens: [],
      candles: {},
    };
    this.syncCandlesToState();
  }

  private rebuildAggregatorFromState(): void {
    this.candleAggregator = new CandleAggregator({ maxBarsPerSeries: MAX_BARS_PER_SERIES });
    const now = Date.now();
    for (const [key, bars] of Object.entries(this.state.candles ?? {})) {
      const parts = key.split('::');
      if (parts.length !== 3) continue;
      const [scope, symbol, tf] = parts as [string, string, Timeframe];
      if (!TIMEFRAMES.includes(tf) || !Array.isArray(bars)) continue;
      this.candleAggregator.seedCandles(scope, symbol, tf, bars);
    }
    for (const inst of this.state.instruments) {
      if (this.state.basePrices[inst.symbol] === undefined) {
        this.state.basePrices[inst.symbol] = inst.baseSeedPrice;
      }
      for (const tf of TIMEFRAMES) {
        if (this.candleAggregator.getCandles('global', inst.symbol, tf).length === 0) {
          const bars = generateHistoricalCandles(
            inst,
            tf,
            INITIAL_SEED_BARS,
            now,
            this.state.basePrices[inst.symbol],
          );
          this.candleAggregator.seedCandles('global', inst.symbol, tf, bars);
        }
      }
    }
  }

  private syncCandlesToState(): void {
    const nextCandles: Record<string, Candle[]> = {};
    const userScopes = new Set<string>(['global']);
    for (const u of this.state.users) {
      userScopes.add(userScope(u.id));
    }
    for (const key of Object.keys(this.state.candles ?? {})) {
      const firstSep = key.indexOf('::');
      if (firstSep > 0) userScopes.add(key.slice(0, firstSep));
    }
    for (const scope of userScopes) {
      for (const inst of this.state.instruments) {
        for (const tf of TIMEFRAMES) {
          const bars = this.candleAggregator.getCandles(scope, inst.symbol, tf, { limit: MAX_BARS_PER_SERIES });
          if (bars.length > 0) {
            nextCandles[`${scope}::${inst.symbol}::${tf}`] = bars;
          }
        }
      }
    }
    this.state.candles = nextCandles;
  }

  persistStateNow(): void {
    if (!this.storage) return;
    this.syncCandlesToState();
    try {
      this.storage.setItem(DEMO_STATE_STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Trim candles aggressively if localStorage quota is tight
      for (const key of Object.keys(this.state.candles)) {
        const bars = this.state.candles[key];
        if (bars && bars.length > 100) {
          this.state.candles[key] = bars.slice(bars.length - 100);
        }
      }
      try {
        this.storage.setItem(DEMO_STATE_STORAGE_KEY, JSON.stringify(this.state));
      } catch {
        // ignore unrecoverable quota error
      }
    }
  }

  private persistThrottled(nowMs: number): void {
    if (nowMs - this.lastTickPersistAt >= TICK_PERSIST_THROTTLE_MS) {
      this.lastTickPersistAt = nowMs;
      this.persistStateNow();
    }
  }

  private requireAuthUser(): StoredUser {
    if (!this.state.activeUserId) {
      throw new AppError(ErrorCode.UNAUTHORIZED, 'Требуется авторизация', 401);
    }
    const user = this.state.users.find((u) => u.id === this.state.activeUserId);
    if (!user) {
      this.state.activeUserId = null;
      this.state.activeTokens = null;
      throw new AppError(ErrorCode.UNAUTHORIZED, 'Пользователь не найден', 401);
    }
    if (user.status === 'suspended') {
      throw new AppError(ErrorCode.USER_SUSPENDED, 'Учётная запись заблокирована', 403);
    }
    return user;
  }

  private requireAdminUser(): StoredUser {
    const user = this.requireAuthUser();
    if (user.role !== 'admin') {
      throw new AppError(ErrorCode.FORBIDDEN, 'Требуются права администратора', 403);
    }
    return user;
  }

  private issueTokens(userId: string): AuthTokens {
    const tokens: AuthTokens = {
      accessToken: `demo-acc-${userId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      refreshToken: `demo-ref-${userId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      expiresInSec: 3600,
    };
    this.state.activeUserId = userId;
    this.state.activeTokens = tokens;
    return tokens;
  }

  private validateSchema<T>(schema: { safeParse: (v: unknown) => { success: boolean; data?: T; error?: { issues: Array<{ message: string }> } } }, input: unknown): T {
    const res = schema.safeParse(input);
    if (!res.success) {
      const msg = res.error?.issues?.[0]?.message ?? 'Некорректные данные';
      throw new AppError(ErrorCode.VALIDATION_ERROR, msg, 400);
    }
    return res.data as T;
  }

  private appendLedger(
    user: StoredUser,
    type: LedgerEntryType,
    amountCents: number,
    referenceId: string | null,
    description: string,
    nowMs: number,
  ): LedgerEntry {
    const entry: LedgerEntry = {
      id: makeId('led'),
      userId: user.id,
      type,
      amountCents,
      balanceAfterCents: user.balanceCents,
      frozenAfterCents: user.frozenBalanceCents,
      referenceId,
      description,
      createdAt: nowMs,
    };
    this.state.ledger.unshift(entry);
    return entry;
  }

  private appendAudit(
    actor: StoredUser,
    action: string,
    targetType: string,
    targetId: string,
    payload: Record<string, unknown>,
    nowMs: number,
  ): void {
    this.state.auditLogs.unshift({
      id: makeId('aud'),
      actorUserId: actor.id,
      actorEmail: actor.email,
      action,
      targetType,
      targetId,
      payload,
      createdAt: nowMs,
    });
    if (this.state.auditLogs.length > 500) {
      this.state.auditLogs.length = 500;
    }
  }

  private applyModifierLifecycle(
    resolved: ReturnType<typeof resolveEffectiveQuote>,
    nowMs: number,
  ): void {
    for (const id of resolved.promotedModifierIds) {
      const mod = this.state.modifiers.find((m) => m.id === id);
      if (mod && mod.status === 'scheduled') {
        mod.status = 'active';
        mod.updatedAt = nowMs;
      }
    }
    for (const id of resolved.expiredModifierIds) {
      const mod = this.state.modifiers.find((m) => m.id === id);
      if (mod && (mod.status === 'active' || mod.status === 'scheduled')) {
        mod.status = 'expired';
        mod.updatedAt = nowMs;
      }
    }
    for (const transition of resolved.completedScenarios) {
      const scen = this.state.modifiers.find((m) => m.id === transition.modifierId);
      if (scen && scen.status !== 'completed') {
        scen.status = 'completed';
        scen.updatedAt = nowMs;
        if (transition.persistFinalOffset) {
          const persistedOffset: QuoteModifier = {
            id: makeId('mod'),
            symbol: scen.symbol,
            scope: scen.scope,
            targetUserId: scen.targetUserId,
            overrideGlobal: scen.overrideGlobal,
            status: 'active',
            startsAt: nowMs,
            endsAt: scen.endsAt,
            createdBy: scen.createdBy,
            note: `Закреплённое смещение из сценария ${scen.id}`,
            createdAt: nowMs,
            updatedAt: nowMs,
            type: 'offset',
            config: {
              unit: 'points',
              value: transition.replacementOffsetPoints,
              rampMs: 0,
              easing: 'linear',
            },
          };
          this.state.modifiers.push(persistedOffset);
        }
      }
    }
  }

  private resolveQuoteForUser(inst: Instrument, userId: string | null, nowMs: number): QuoteTick {
    const baseMid = this.state.basePrices[inst.symbol] ?? inst.baseSeedPrice;
    const baseTick: BaseTick = { symbol: inst.symbol, mid: baseMid, timestamp: nowMs };
    const resolved = resolveEffectiveQuote(inst, baseTick, this.state.modifiers, userId, nowMs);
    this.applyModifierLifecycle(resolved, nowMs);
    return resolved.quote;
  }

  private getQuotesMapForUser(userId: string | null, nowMs: number): Record<string, QuoteTick> {
    const map: Record<string, QuoteTick> = {};
    for (const inst of this.state.instruments) {
      map[inst.symbol] = this.resolveQuoteForUser(inst, userId, nowMs);
    }
    return map;
  }

  private getQuotesForActiveUser(symbols?: string[]): QuoteTick[] {
    const nowMs = Date.now();
    const activeUser = this.state.activeUserId
      ? this.state.users.find((u) => u.id === this.state.activeUserId) ?? null
      : null;
    const role = activeUser?.role ?? 'trader';
    const wanted = symbols && symbols.length > 0 ? new Set(symbols.map((s) => s.trim().toUpperCase())) : null;
    const result: QuoteTick[] = [];
    for (const inst of this.state.instruments) {
      if (wanted && !wanted.has(inst.symbol)) continue;
      const quote = this.resolveQuoteForUser(inst, activeUser?.id ?? null, nowMs);
      result.push(sanitizeQuoteForUser(quote, role));
    }
    return result;
  }

  private computeUserPositionsAndMetrics(
    user: StoredUser,
    nowMs: number,
    quotesMap?: Record<string, QuoteTick>,
  ): { openPositions: PositionWithPnl[]; metrics: AccountMetrics; quotes: Record<string, QuoteTick> } {
    const quotes = quotesMap ?? this.getQuotesMapForUser(user.id, nowMs);
    const openPositions: PositionWithPnl[] = [];

    for (const pos of this.state.positions) {
      if (pos.userId !== user.id || pos.status !== 'open') continue;
      const inst = this.state.instruments.find((i) => i.symbol === pos.symbol);
      const quote = quotes[pos.symbol];
      if (!inst || !quote) continue;
      const markPrice = pos.side === 'buy' ? quote.bid : quote.ask;
      const grossPnlUsd = computeGrossPnlUsd({
        side: pos.side,
        lots: pos.lots,
        contractSize: pos.contractSize,
        entryPrice: pos.entryPrice,
        bid: quote.bid,
        ask: quote.ask,
        baseCurrency: inst.baseCurrency,
        quoteCurrency: inst.quoteCurrency,
        scopeQuotes: quotes,
      });
      const unrealizedPnlUsd = round2(grossPnlUsd + pos.swapUsd);
      openPositions.push({
        ...pos,
        markPrice,
        grossPnlUsd,
        unrealizedPnlUsd,
      });
    }

    const metrics = computeAccountMetrics({
      balanceCents: user.balanceCents,
      frozenBalanceCents: user.frozenBalanceCents,
      openPositionsWithPnl: openPositions,
      marginCallLevelPct: user.marginCallLevelPct,
      stopOutLevelPct: user.stopOutLevelPct,
    });

    return { openPositions, metrics, quotes };
  }

  private closePositionInternal(
    user: StoredUser,
    pos: Position,
    inst: Instrument,
    quotes: Record<string, QuoteTick>,
    closeLots: number,
    closeReason: CloseReason,
    nowMs: number,
    explicitClosePrice?: number,
  ): { position: PositionWithPnl; execution: Execution } {
    const quote = quotes[pos.symbol]!;
    const execPrice = explicitClosePrice ?? (pos.side === 'buy' ? quote.bid : quote.ask);
    const actualLots = Math.min(pos.lots, closeLots);
    const isPartial = actualLots < pos.lots - 1e-8;
    const ratio = actualLots / pos.lots;

    const grossPnlUsd = computeGrossPnlUsd({
      side: pos.side,
      lots: actualLots,
      contractSize: pos.contractSize,
      entryPrice: pos.entryPrice,
      bid: pos.side === 'buy' ? execPrice : quote.bid,
      ask: pos.side === 'sell' ? execPrice : quote.ask,
      baseCurrency: inst.baseCurrency,
      quoteCurrency: inst.quoteCurrency,
      scopeQuotes: quotes,
    });

    const closedSwap = round2(pos.swapUsd * ratio);
    const realizedPnlUsd = round2(grossPnlUsd + closedSwap);
    const realizedCents = toCents(realizedPnlUsd);
    user.balanceCents += realizedCents;
    user.updatedAt = nowMs;

    this.appendLedger(
      user,
      'trade_realized_pnl',
      realizedCents,
      pos.id,
      `Фиксация результата ${pos.symbol} (${actualLots} лот, ${closeReason})`,
      nowMs,
    );

    const execution: Execution = {
      id: makeId('exe'),
      orderId: makeId('ord'),
      positionId: pos.id,
      userId: user.id,
      symbol: pos.symbol,
      side: pos.side,
      action: closeReason === 'stop_out' ? 'liquidate' : isPartial ? 'partial_close' : 'close',
      lots: actualLots,
      price: execPrice,
      commissionUsd: 0,
      realizedPnlUsd,
      executedAt: nowMs,
    };
    this.state.executions.unshift(execution);

    if (isPartial) {
      const remainingLots = roundToDigits(pos.lots - actualLots, 4);
      pos.lots = remainingLots;
      pos.swapUsd = round2(pos.swapUsd - closedSwap);
      pos.marginUsd = computeMarginUsd(remainingLots, pos.contractSize, pos.baseToUsdAtOpen, pos.leverage);
      pos.marginCents = computeMarginCents(remainingLots, pos.contractSize, pos.baseToUsdAtOpen, pos.leverage);
      pos.realizedPnlUsd = round2((pos.realizedPnlUsd ?? 0) + realizedPnlUsd);
      pos.updatedAt = nowMs;
    } else {
      pos.status = closeReason === 'stop_out' ? 'liquidated' : 'closed';
      pos.closePrice = execPrice;
      pos.closeReason = closeReason;
      pos.realizedPnlUsd = round2((pos.realizedPnlUsd ?? 0) + realizedPnlUsd);
      pos.closedAt = nowMs;
      pos.updatedAt = nowMs;
    }

    if (user.id === this.state.activeUserId) {
      this.realtime.emit({ type: 'execution', execution });
      this.realtime.emit({ type: 'position_update', position: { ...pos } });
    }

    const remainingGross = pos.status === 'open'
      ? computeGrossPnlUsd({
          side: pos.side,
          lots: pos.lots,
          contractSize: pos.contractSize,
          entryPrice: pos.entryPrice,
          bid: quote.bid,
          ask: quote.ask,
          baseCurrency: inst.baseCurrency,
          quoteCurrency: inst.quoteCurrency,
          scopeQuotes: quotes,
        })
      : 0;

    return {
      position: {
        ...pos,
        markPrice: execPrice,
        grossPnlUsd: pos.status === 'open' ? remainingGross : grossPnlUsd,
        unrealizedPnlUsd: pos.status === 'open' ? round2(remainingGross + pos.swapUsd) : 0,
      },
      execution,
    };
  }

  private openPositionFromOrder(
    user: StoredUser,
    order: Order,
    inst: Instrument,
    quotes: Record<string, QuoteTick>,
    entryPrice: number,
    nowMs: number,
  ): PositionWithPnl {
    const quote = quotes[inst.symbol]!;
    const baseToUsd = computeBaseToUsdAtOpen(inst, entryPrice, quotes);
    const leverage = Math.min(user.leverage, inst.maxLeverage);
    const marginUsd = computeMarginUsd(order.lots, inst.contractSize, baseToUsd, leverage);
    const marginCents = computeMarginCents(order.lots, inst.contractSize, baseToUsd, leverage);
    const commissionUsd = computeCommissionUsd(order.lots, inst.commissionPerLotUsd);
    const commissionCents = toCents(commissionUsd);

    const { metrics } = this.computeUserPositionsAndMetrics(user, nowMs, quotes);
    if (metrics.freeMargin < marginUsd + commissionUsd) {
      throw new AppError(
        ErrorCode.INSUFFICIENT_MARGIN,
        `Недостаточно свободной маржи: требуется $${(marginUsd + commissionUsd).toFixed(2)}, доступно $${metrics.freeMargin.toFixed(2)}`,
        422,
      );
    }

    if (commissionCents > 0) {
      user.balanceCents -= commissionCents;
      user.updatedAt = nowMs;
    }

    const position: Position = {
      id: makeId('pos'),
      userId: user.id,
      symbol: inst.symbol,
      side: order.side,
      status: 'open',
      lots: order.lots,
      entryPrice,
      closePrice: null,
      stopLoss: order.stopLoss,
      takeProfit: order.takeProfit,
      leverage,
      contractSize: inst.contractSize,
      baseToUsdAtOpen: baseToUsd,
      marginUsd,
      marginCents,
      commissionUsd,
      swapUsd: 0,
      realizedPnlUsd: null,
      closeReason: null,
      openedAt: nowMs,
      closedAt: null,
      updatedAt: nowMs,
    };
    this.state.positions.unshift(position);

    order.status = 'filled';
    order.filledPrice = entryPrice;
    order.positionId = position.id;
    order.filledAt = nowMs;
    order.updatedAt = nowMs;

    if (commissionCents > 0) {
      this.appendLedger(
        user,
        'trade_commission',
        -commissionCents,
        position.id,
        `Комиссия по сделке ${inst.symbol} (${order.lots} лот)`,
        nowMs,
      );
    }

    const execution: Execution = {
      id: makeId('exe'),
      orderId: order.id,
      positionId: position.id,
      userId: user.id,
      symbol: inst.symbol,
      side: order.side,
      action: 'open',
      lots: order.lots,
      price: entryPrice,
      commissionUsd,
      realizedPnlUsd: 0,
      executedAt: nowMs,
    };
    this.state.executions.unshift(execution);

    const grossPnlUsd = computeGrossPnlUsd({
      side: position.side,
      lots: position.lots,
      contractSize: position.contractSize,
      entryPrice: position.entryPrice,
      bid: quote.bid,
      ask: quote.ask,
      baseCurrency: inst.baseCurrency,
      quoteCurrency: inst.quoteCurrency,
      scopeQuotes: quotes,
    });

    const posWithPnl: PositionWithPnl = {
      ...position,
      markPrice: position.side === 'buy' ? quote.bid : quote.ask,
      grossPnlUsd,
      unrealizedPnlUsd: round2(grossPnlUsd + position.swapUsd),
    };

    if (user.id === this.state.activeUserId) {
      this.realtime.emit({ type: 'order_update', order: { ...order } });
      this.realtime.emit({ type: 'position_update', position: { ...position } });
      this.realtime.emit({ type: 'execution', execution });
    }

    return posWithPnl;
  }

  private evaluateUserTradingRisk(user: StoredUser, nowMs: number): void {
    const quotes = this.getQuotesMapForUser(user.id, nowMs);
    let mutated = false;

    // 1. Trigger pending orders
    for (const order of this.state.orders) {
      if (order.userId !== user.id || order.status !== 'pending') continue;
      const inst = this.state.instruments.find((i) => i.symbol === order.symbol);
      const quote = quotes[order.symbol];
      if (!inst || !quote || !inst.tradingEnabled || quote.tradingEnabled === false) continue;
      if (!shouldTriggerPendingOrder(order, quote)) continue;

      const fillPrice = getPendingOrderFillPrice(order, quote);
      try {
        this.openPositionFromOrder(user, order, inst, quotes, fillPrice, nowMs);
        mutated = true;
      } catch (err) {
        order.status = 'rejected';
        order.rejectReason = err instanceof Error ? err.message : 'Ордер отклонён при активации';
        order.updatedAt = nowMs;
        mutated = true;
        if (user.id === this.state.activeUserId) {
          this.realtime.emit({ type: 'order_update', order: { ...order } });
        }
      }
    }

    // 2. Trigger SL / TP on open positions
    for (const pos of this.state.positions) {
      if (pos.userId !== user.id || pos.status !== 'open') continue;
      const inst = this.state.instruments.find((i) => i.symbol === pos.symbol);
      const quote = quotes[pos.symbol];
      if (!inst || !quote) continue;
      const trigger = shouldTriggerSlTp(pos, quote);
      if (!trigger) continue;
      this.closePositionInternal(user, pos, inst, quotes, pos.lots, trigger.reason, nowMs, trigger.closePrice);
      mutated = true;
      if (user.id === this.state.activeUserId) {
        this.realtime.emit({
          type: 'notification',
          level: trigger.reason === 'take_profit' ? 'info' : 'warning',
          title: trigger.reason === 'take_profit' ? 'Take-Profit исполнен' : 'Stop-Loss исполнен',
          message: `Позиция ${pos.symbol} (${pos.lots} лот) закрыта по цене ${trigger.closePrice.toFixed(inst.digits)}`,
          timestamp: nowMs,
        });
      }
    }

    // 3. Stop-out liquidation loop
    for (let guard = 0; guard < 20; guard++) {
      const { openPositions, metrics } = this.computeUserPositionsAndMetrics(user, nowMs, quotes);
      if (!metrics.stopOutActive || openPositions.length === 0) break;
      const worst = selectStopOutPosition(openPositions);
      if (!worst) break;
      const rawPos = this.state.positions.find((p) => p.id === worst.id);
      const inst = this.state.instruments.find((i) => i.symbol === worst.symbol);
      if (!rawPos || !inst) break;
      this.closePositionInternal(user, rawPos, inst, quotes, rawPos.lots, 'stop_out', nowMs);
      mutated = true;
      if (user.id === this.state.activeUserId) {
        this.realtime.emit({
          type: 'notification',
          level: 'error',
          title: 'Stop Out',
          message: `Принудительная ликвидация позиции ${rawPos.symbol} (${rawPos.lots} лот)`,
          timestamp: nowMs,
        });
      }
    }

    if (mutated) {
      this.persistStateNow();
      if (user.id === this.state.activeUserId) {
        const { metrics } = this.computeUserPositionsAndMetrics(user, nowMs, quotes);
        this.realtime.emit({ type: 'account_update', metrics });
      }
    }
  }

  /**
   * Advances the synthetic market feed by one tick, updates candles & modifier lifecycles,
   * evaluates pending orders / SL / TP / Stop Out, and emits realtime frames.
   * Exposed publicly so deterministic tests can drive ticks without timers.
   */
  stepMarket(nowMs = Date.now()): void {
    const activeUser = this.state.activeUserId
      ? this.state.users.find((u) => u.id === this.state.activeUserId) ?? null
      : null;
    const activeRole = activeUser?.role ?? 'trader';

    for (const inst of this.state.instruments) {
      const prevMid = this.state.basePrices[inst.symbol] ?? inst.baseSeedPrice;
      const nextBaseMid =
        inst.feedEnabled && !inst.priceFreeze
          ? stepSyntheticPrice(prevMid, inst, TICK_INTERVAL_MS, this.getNormalGen(inst.symbol)())
          : prevMid;
      this.state.basePrices[inst.symbol] = nextBaseMid;

      const baseTick: BaseTick = { symbol: inst.symbol, mid: nextBaseMid, timestamp: nowMs };
      const globalResolved = resolveEffectiveQuote(inst, baseTick, this.state.modifiers, null, nowMs);
      this.applyModifierLifecycle(globalResolved, nowMs);

      if (globalResolved.quote.feedEnabled !== false) {
        this.candleAggregator.update('global', inst.symbol, globalResolved.quote.mid, nowMs, 1);
      }

      let activeUserQuote = globalResolved.quote;
      if (activeUser) {
        const userResolved = resolveEffectiveQuote(inst, baseTick, this.state.modifiers, activeUser.id, nowMs);
        this.applyModifierLifecycle(userResolved, nowMs);
        activeUserQuote = userResolved.quote;

        const hasUserScopeSeries =
          this.candleAggregator.getCandles(userScope(activeUser.id), inst.symbol, '1m').length > 0;
        const differsFromGlobal =
          Math.abs(userResolved.quote.mid - globalResolved.quote.mid) > 1e-12 ||
          userResolved.activeModifierIds.some((id) => {
            const mod = this.state.modifiers.find((m) => m.id === id);
            return mod?.scope === 'user';
          });

        if (userResolved.quote.feedEnabled !== false && (differsFromGlobal || hasUserScopeSeries)) {
          this.candleAggregator.update(userScope(activeUser.id), inst.symbol, userResolved.quote.mid, nowMs, 1);
        }
      }

      if (this.realtime.subscribedQuotes.has(inst.symbol)) {
        this.realtime.emit({
          type: 'quote',
          quote: sanitizeQuoteForUser(activeUserQuote, activeRole),
        });
      }

      if (this.realtime.subscribedCandle?.symbol === inst.symbol && activeUserQuote.feedEnabled !== false) {
        const tf = this.realtime.subscribedCandle.timeframe;
        const candles = activeUser
          ? this.candleAggregator.getMergedCandles(activeUser.id, inst.symbol, tf, { limit: 1 })
          : this.candleAggregator.getCandles('global', inst.symbol, tf, { limit: 1 });
        const latest = candles[candles.length - 1];
        if (latest) {
          this.realtime.emit({
            type: 'candle_update',
            symbol: inst.symbol,
            timeframe: tf,
            candle: latest,
          });
        }
      }
    }

    // Evaluate orders & risk for every user with open positions or pending orders
    const usersWithActivity = new Set<string>();
    for (const o of this.state.orders) {
      if (o.status === 'pending') usersWithActivity.add(o.userId);
    }
    for (const p of this.state.positions) {
      if (p.status === 'open') usersWithActivity.add(p.userId);
    }
    for (const userId of usersWithActivity) {
      const u = this.state.users.find((x) => x.id === userId);
      if (u) this.evaluateUserTradingRisk(u, nowMs);
    }

    if (activeUser && usersWithActivity.has(activeUser.id)) {
      const { metrics } = this.computeUserPositionsAndMetrics(activeUser, nowMs);
      this.realtime.emit({ type: 'account_update', metrics });
    }

    this.persistThrottled(nowMs);
  }

  private createApiClient(): ApiClient {
    return {
      register: async (input: RegisterInput): Promise<AuthSessionResponse> => {
        const data = this.validateSchema(registerSchema, input);
        const exists = this.state.users.some((u) => u.email === data.email);
        if (exists) {
          throw new AppError(ErrorCode.EMAIL_ALREADY_EXISTS, 'Пользователь с таким email уже существует', 409);
        }
        const now = Date.now();
        const user: StoredUser = {
          id: makeId('user'),
          email: data.email,
          displayName: data.displayName,
          role: 'trader',
          status: 'active',
          totpEnabled: false,
          balanceCents: 0,
          frozenBalanceCents: 0,
          leverage: 100,
          marginCallLevelPct: 100,
          stopOutLevelPct: 50,
          createdAt: now,
          updatedAt: now,
          password: data.password,
          totpSecret: null,
          pendingTotpSecret: null,
        };
        this.state.users.push(user);
        const tokens = this.issueTokens(user.id);
        this.persistStateNow();
        return { requiresTwoFactor: false, user: toPublicUser(user), tokens };
      },

      login: async (input: LoginInput): Promise<AuthSessionResponse> => {
        const data = this.validateSchema(loginSchema, input);
        const user = this.state.users.find((u) => u.email === data.email);
        if (!user || user.password !== data.password) {
          throw new AppError(ErrorCode.INVALID_CREDENTIALS, 'Неверный email или пароль', 401);
        }
        if (user.status === 'suspended') {
          throw new AppError(ErrorCode.USER_SUSPENDED, 'Учётная запись заблокирована администратором', 403);
        }
        if (user.totpEnabled && user.totpSecret) {
          const challengeToken = makeId('2fa');
          this.twoFactorChallenges.set(challengeToken, {
            challengeToken,
            userId: user.id,
            expiresAt: Date.now() + 5 * 60_000,
          });
          return { requiresTwoFactor: true, challengeToken };
        }
        const tokens = this.issueTokens(user.id);
        this.persistStateNow();
        return { requiresTwoFactor: false, user: toPublicUser(user), tokens };
      },

      verifyTwoFactor: async (input: VerifyTwoFactorInput): Promise<AuthSessionResponse> => {
        const rec = this.twoFactorChallenges.get(input.challengeToken);
        if (!rec || rec.expiresAt < Date.now()) {
          this.twoFactorChallenges.delete(input.challengeToken);
          throw new AppError(ErrorCode.TWO_FACTOR_INVALID, 'Сессия 2FA истекла, войдите снова', 401);
        }
        const user = this.state.users.find((u) => u.id === rec.userId);
        if (!user || !user.totpSecret || !verifyTotpCode(user.totpSecret, input.code)) {
          throw new AppError(ErrorCode.TWO_FACTOR_INVALID, 'Неверный код 2FA', 401);
        }
        this.twoFactorChallenges.delete(input.challengeToken);
        const tokens = this.issueTokens(user.id);
        this.persistStateNow();
        return { requiresTwoFactor: false, user: toPublicUser(user), tokens };
      },

      setupTwoFactor: async (): Promise<TwoFactorSetupResponse> => {
        const user = this.requireAuthUser();
        const secret = generateTotpSecret();
        const otpauthUri = buildOtpauthUri({ secret, accountName: user.email, issuer: 'Aegis Terminal' });
        const qrSvg = generateQrSvg(otpauthUri);
        user.pendingTotpSecret = secret;
        user.updatedAt = Date.now();
        this.persistStateNow();
        return { secret, otpauthUri, qrSvg };
      },

      enableTwoFactor: async (input: TwoFactorEnableInput): Promise<{ totpEnabled: boolean }> => {
        const user = this.requireAuthUser();
        if (user.totpEnabled) {
          throw new AppError(ErrorCode.TWO_FACTOR_ALREADY_ENABLED, '2FA уже включена', 400);
        }
        const secret = input.secret ?? user.pendingTotpSecret;
        if (!secret) {
          throw new AppError(ErrorCode.TWO_FACTOR_NOT_ENABLED, 'Сначала запустите настройку 2FA', 400);
        }
        if (!verifyTotpCode(secret, input.code)) {
          throw new AppError(ErrorCode.TWO_FACTOR_INVALID, 'Неверный код подтверждения 2FA', 400);
        }
        user.totpSecret = secret;
        user.pendingTotpSecret = null;
        user.totpEnabled = true;
        user.updatedAt = Date.now();
        this.persistStateNow();
        return { totpEnabled: true };
      },

      disableTwoFactor: async (input: TwoFactorDisableInput): Promise<{ totpEnabled: boolean }> => {
        const user = this.requireAuthUser();
        if (!user.totpEnabled || !user.totpSecret) {
          throw new AppError(ErrorCode.TWO_FACTOR_NOT_ENABLED, '2FA не включена', 400);
        }
        if (user.password !== input.password) {
          throw new AppError(ErrorCode.INVALID_CREDENTIALS, 'Неверный пароль', 401);
        }
        if (!verifyTotpCode(user.totpSecret, input.code)) {
          throw new AppError(ErrorCode.TWO_FACTOR_INVALID, 'Неверный код 2FA', 400);
        }
        user.totpEnabled = false;
        user.totpSecret = null;
        user.pendingTotpSecret = null;
        user.updatedAt = Date.now();
        this.persistStateNow();
        return { totpEnabled: false };
      },

      refresh: async (input: RefreshTokenInput): Promise<AuthTokens> => {
        if (!this.state.activeTokens || this.state.activeTokens.refreshToken !== input.refreshToken) {
          throw new AppError(ErrorCode.TOKEN_INVALID, 'Недействительный refresh-токен', 401);
        }
        const user = this.requireAuthUser();
        const tokens = this.issueTokens(user.id);
        this.persistStateNow();
        return tokens;
      },

      logout: async (): Promise<void> => {
        this.state.activeUserId = null;
        this.state.activeTokens = null;
        this.realtime.disconnect();
        this.persistStateNow();
      },

      requestPasswordReset: async (input: PasswordResetRequestInput): Promise<{ ok: boolean }> => {
        const email = input.email.trim().toLowerCase();
        const user = this.state.users.find((u) => u.email === email);
        if (user) {
          const now = Date.now();
          const token = makeId('rst');
          this.state.passwordResetTokens.push({
            token,
            userId: user.id,
            email,
            expiresAt: now + 3600_000,
            used: false,
          });
          this.state.devOutbox.unshift({
            id: makeId('msg'),
            to: email,
            subject: 'Сброс пароля — Aegis Terminal (Demo Outbox)',
            body: `Токен сброса пароля: ${token}`,
            token,
            createdAt: now,
          });
          if (this.state.devOutbox.length > 50) {
            this.state.devOutbox.length = 50;
          }
          this.persistStateNow();
        }
        return { ok: true };
      },

      confirmPasswordReset: async (input: PasswordResetConfirmInput): Promise<{ ok: boolean }> => {
        if (!input.newPassword || input.newPassword.length < 8) {
          throw new AppError(ErrorCode.VALIDATION_ERROR, 'Пароль должен содержать минимум 8 символов', 400);
        }
        const rec = this.state.passwordResetTokens.find((t) => t.token === input.token);
        if (!rec || rec.used || rec.expiresAt < Date.now()) {
          throw new AppError(ErrorCode.PASSWORD_RESET_INVALID, 'Токен сброса недействителен или истёк', 400);
        }
        const user = this.state.users.find((u) => u.id === rec.userId);
        if (!user) {
          throw new AppError(ErrorCode.NOT_FOUND, 'Пользователь не найден', 404);
        }
        user.password = input.newPassword;
        user.updatedAt = Date.now();
        rec.used = true;
        this.persistStateNow();
        return { ok: true };
      },

      getDevOutbox: async (): Promise<DevOutboxMessage[]> => {
        return [...this.state.devOutbox];
      },

      getMe: async (): Promise<UserProfile> => {
        const user = this.requireAuthUser();
        return toPublicUser(user);
      },

      updateProfile: async (input: UpdateProfileInput): Promise<UserProfile> => {
        const user = this.requireAuthUser();
        const data = this.validateSchema(updateProfileSchema, input);
        if (data.displayName !== undefined) user.displayName = data.displayName;
        if (data.leverage !== undefined) user.leverage = data.leverage;
        user.updatedAt = Date.now();
        this.persistStateNow();
        return toPublicUser(user);
      },

      changePassword: async (input: ChangePasswordInput): Promise<{ ok: boolean }> => {
        const user = this.requireAuthUser();
        const data = this.validateSchema(changePasswordSchema, input);
        if (user.password !== data.currentPassword) {
          throw new AppError(ErrorCode.INVALID_CREDENTIALS, 'Текущий пароль неверен', 401);
        }
        user.password = data.newPassword;
        user.updatedAt = Date.now();
        this.persistStateNow();
        return { ok: true };
      },

      listInstruments: async (): Promise<Instrument[]> => {
        return this.state.instruments.map((i) => ({ ...i }));
      },

      getInstrument: async (symbol: string): Promise<Instrument> => {
        const sym = symbol.trim().toUpperCase();
        const inst = this.state.instruments.find((i) => i.symbol === sym);
        if (!inst) {
          throw new AppError(ErrorCode.INSTRUMENT_NOT_FOUND, `Инструмент ${sym} не найден`, 404);
        }
        return { ...inst };
      },

      listQuotes: async (symbols?: string[]): Promise<QuoteTick[]> => {
        return this.getQuotesForActiveUser(symbols);
      },

      getCandles: async (query: CandleQuery): Promise<Candle[]> => {
        const sym = query.symbol.trim().toUpperCase();
        const inst = this.state.instruments.find((i) => i.symbol === sym);
        if (!inst) {
          throw new AppError(ErrorCode.INSTRUMENT_NOT_FOUND, `Инструмент ${sym} не найден`, 404);
        }
        const opts = { limit: query.limit ?? 220, from: query.from, to: query.to };
        if (this.state.activeUserId) {
          return this.candleAggregator.getMergedCandles(this.state.activeUserId, sym, query.timeframe, opts);
        }
        return this.candleAggregator.getCandles('global', sym, query.timeframe, opts);
      },

      getAccountMetrics: async (): Promise<AccountMetrics> => {
        const user = this.requireAuthUser();
        return this.computeUserPositionsAndMetrics(user, Date.now()).metrics;
      },

      listOrders: async (filter?: { status?: OrderStatus; symbol?: string; limit?: number }): Promise<Order[]> => {
        const user = this.requireAuthUser();
        let list = this.state.orders.filter((o) => o.userId === user.id);
        if (filter?.status) list = list.filter((o) => o.status === filter.status);
        if (filter?.symbol) {
          const sym = filter.symbol.trim().toUpperCase();
          list = list.filter((o) => o.symbol === sym);
        }
        if (filter?.limit !== undefined) list = list.slice(0, filter.limit);
        return list.map((o) => ({ ...o }));
      },

      placeOrder: async (input: PlaceOrderInput): Promise<{ order: Order; position?: PositionWithPnl | null }> => {
        const user = this.requireAuthUser();
        const data = this.validateSchema(placeOrderSchema, input);
        const inst = this.state.instruments.find((i) => i.symbol === data.symbol);
        if (!inst) {
          throw new AppError(ErrorCode.INSTRUMENT_NOT_FOUND, `Инструмент ${data.symbol} не найден`, 404);
        }
        const nowMs = Date.now();
        const quotes = this.getQuotesMapForUser(user.id, nowMs);
        const quote = quotes[inst.symbol]!;
        const validation = validateOrderPlacement(data, inst, quote);
        if (!validation.valid) {
          throw new AppError(validation.code, validation.message, 422);
        }

        const order: Order = {
          id: makeId('ord'),
          userId: user.id,
          symbol: inst.symbol,
          side: data.side,
          type: data.type,
          status: 'pending',
          lots: data.lots,
          requestedPrice: data.type === 'market' ? null : (data.price ?? null),
          filledPrice: null,
          stopLoss: data.stopLoss ?? null,
          takeProfit: data.takeProfit ?? null,
          positionId: null,
          rejectReason: null,
          clientOrderId: data.clientOrderId ?? null,
          createdAt: nowMs,
          updatedAt: nowMs,
          filledAt: null,
        };
        this.state.orders.unshift(order);

        let position: PositionWithPnl | null = null;
        if (data.type === 'market') {
          const entryPrice = data.side === 'buy' ? quote.ask : quote.bid;
          try {
            position = this.openPositionFromOrder(user, order, inst, quotes, entryPrice, nowMs);
          } catch (err) {
            this.state.orders = this.state.orders.filter((o) => o.id !== order.id);
            throw err;
          }
        } else {
          this.realtime.emit({ type: 'order_update', order: { ...order } });
        }

        this.persistStateNow();
        const { metrics } = this.computeUserPositionsAndMetrics(user, nowMs, quotes);
        this.realtime.emit({ type: 'account_update', metrics });
        return { order: { ...order }, position };
      },

      cancelOrder: async (orderId: string): Promise<Order> => {
        const user = this.requireAuthUser();
        const order = this.state.orders.find((o) => o.id === orderId && o.userId === user.id);
        if (!order) {
          throw new AppError(ErrorCode.ORDER_NOT_FOUND, 'Ордер не найден', 404);
        }
        if (order.status !== 'pending') {
          throw new AppError(ErrorCode.ORDER_NOT_CANCELLABLE, 'Можно отменить только отложенный ордер', 409);
        }
        order.status = 'cancelled';
        order.updatedAt = Date.now();
        this.persistStateNow();
        this.realtime.emit({ type: 'order_update', order: { ...order } });
        return { ...order };
      },

      listPositions: async (filter?: { status?: PositionStatus; symbol?: string; limit?: number }): Promise<PositionWithPnl[]> => {
        const user = this.requireAuthUser();
        const nowMs = Date.now();
        const quotes = this.getQuotesMapForUser(user.id, nowMs);
        const { openPositions } = this.computeUserPositionsAndMetrics(user, nowMs, quotes);
        const openById = new Map(openPositions.map((p) => [p.id, p]));

        let list = this.state.positions.filter((p) => p.userId === user.id);
        if (filter?.status) list = list.filter((p) => p.status === filter.status);
        if (filter?.symbol) {
          const sym = filter.symbol.trim().toUpperCase();
          list = list.filter((p) => p.symbol === sym);
        }
        if (filter?.limit !== undefined) list = list.slice(0, filter.limit);

        return list.map((pos) => {
          const live = openById.get(pos.id);
          if (live) return live;
          return {
            ...pos,
            markPrice: pos.closePrice ?? pos.entryPrice,
            grossPnlUsd: pos.realizedPnlUsd ?? 0,
            unrealizedPnlUsd: 0,
          };
        });
      },

      updatePositionSlTp: async (positionId: string, input: UpdatePositionSlTpInput): Promise<PositionWithPnl> => {
        const user = this.requireAuthUser();
        const data = this.validateSchema(updatePositionSlTpSchema, input);
        const pos = this.state.positions.find((p) => p.id === positionId && p.userId === user.id);
        if (!pos) {
          throw new AppError(ErrorCode.POSITION_NOT_FOUND, 'Позиция не найдена', 404);
        }
        if (pos.status !== 'open') {
          throw new AppError(ErrorCode.POSITION_ALREADY_CLOSED, 'Позиция уже закрыта', 409);
        }
        const nowMs = Date.now();
        const quotes = this.getQuotesMapForUser(user.id, nowMs);
        const quote = quotes[pos.symbol];
        const refPrice = quote ? (pos.side === 'buy' ? quote.bid : quote.ask) : pos.entryPrice;
        const nextSl = data.stopLoss !== undefined ? data.stopLoss : pos.stopLoss;
        const nextTp = data.takeProfit !== undefined ? data.takeProfit : pos.takeProfit;
        const validation = validateSlTp(pos.side, refPrice, nextSl, nextTp);
        if (!validation.valid) {
          throw new AppError(validation.code, validation.message, 422);
        }
        pos.stopLoss = nextSl;
        pos.takeProfit = nextTp;
        pos.updatedAt = nowMs;
        this.persistStateNow();
        this.realtime.emit({ type: 'position_update', position: { ...pos } });
        const { openPositions } = this.computeUserPositionsAndMetrics(user, nowMs, quotes);
        return openPositions.find((p) => p.id === pos.id)!;
      },

      closePosition: async (
        positionId: string,
        input?: ClosePositionInput,
      ): Promise<{ position: PositionWithPnl; execution: Execution }> => {
        const user = this.requireAuthUser();
        const pos = this.state.positions.find((p) => p.id === positionId && p.userId === user.id);
        if (!pos) {
          throw new AppError(ErrorCode.POSITION_NOT_FOUND, 'Позиция не найдена', 404);
        }
        if (pos.status !== 'open') {
          throw new AppError(ErrorCode.POSITION_ALREADY_CLOSED, 'Позиция уже закрыта', 409);
        }
        const inst = this.state.instruments.find((i) => i.symbol === pos.symbol);
        if (!inst) {
          throw new AppError(ErrorCode.INSTRUMENT_NOT_FOUND, 'Инструмент не найден', 404);
        }
        const closeLots = input?.lots ?? pos.lots;
        if (!Number.isFinite(closeLots) || closeLots <= 0 || closeLots > pos.lots + 1e-8) {
          throw new AppError(ErrorCode.INVALID_LOT_SIZE, 'Некорректный объём закрытия', 400);
        }
        const nowMs = Date.now();
        const quotes = this.getQuotesMapForUser(user.id, nowMs);
        const result = this.closePositionInternal(user, pos, inst, quotes, closeLots, 'manual', nowMs);
        this.persistStateNow();
        const { metrics } = this.computeUserPositionsAndMetrics(user, nowMs, quotes);
        this.realtime.emit({ type: 'account_update', metrics });
        return result;
      },

      listExecutions: async (filter?: { symbol?: string; limit?: number }): Promise<Execution[]> => {
        const user = this.requireAuthUser();
        let list = this.state.executions.filter((e) => e.userId === user.id);
        if (filter?.symbol) {
          const sym = filter.symbol.trim().toUpperCase();
          list = list.filter((e) => e.symbol === sym);
        }
        if (filter?.limit !== undefined) list = list.slice(0, filter.limit);
        return list.map((e) => ({ ...e }));
      },

      listTransactions: async (filter?: { status?: PaymentStatus; limit?: number }): Promise<PaymentTransaction[]> => {
        const user = this.requireAuthUser();
        let list = this.state.transactions.filter((t) => t.userId === user.id);
        if (filter?.status) list = list.filter((t) => t.status === filter.status);
        if (filter?.limit !== undefined) list = list.slice(0, filter.limit);
        return list.map((t) => ({ ...t }));
      },

      listLedger: async (filter?: { limit?: number }): Promise<LedgerEntry[]> => {
        const user = this.requireAuthUser();
        let list = this.state.ledger.filter((l) => l.userId === user.id);
        if (filter?.limit !== undefined) list = list.slice(0, filter.limit);
        return list.map((l) => ({ ...l }));
      },

      createDeposit: async (input: CreateDepositInput): Promise<{ transaction: PaymentTransaction; session: PaymentStubSession }> => {
        const user = this.requireAuthUser();
        const data = this.validateSchema(createDepositSchema, input);
        const now = Date.now();
        const amountCents = toCents(data.amountUsd);
        const paymentId = makeId('pay');
        const sessionId = makeId('psess');

        const transaction: PaymentTransaction = {
          id: paymentId,
          userId: user.id,
          type: 'deposit',
          method: data.method ?? 'card_stub',
          status: 'pending',
          amountCents,
          currency: 'USD',
          externalRef: `GW-${sessionId.slice(-8).toUpperCase()}`,
          adminNote: null,
          reviewedBy: null,
          reviewedAt: null,
          createdAt: now,
          updatedAt: now,
        };

        const session: PaymentStubSession = {
          sessionId,
          paymentId,
          userId: user.id,
          amountCents,
          currency: 'USD',
          checkoutUrl: `#/pay-stub/${sessionId}`,
          status: 'pending',
          expiresAt: now + 15 * 60_000,
          createdAt: now,
        };

        this.state.transactions.unshift(transaction);
        this.state.paymentSessions.unshift(session);
        this.persistStateNow();
        return { transaction: { ...transaction }, session: { ...session } };
      },

      createWithdrawal: async (input: CreateWithdrawalInput): Promise<PaymentTransaction> => {
        const user = this.requireAuthUser();
        const data = this.validateSchema(createWithdrawalSchema, input);
        const now = Date.now();
        const amountCents = toCents(data.amountUsd);
        const { metrics } = this.computeUserPositionsAndMetrics(user, now);
        if (amountCents > toCents(metrics.withdrawableBalance) || amountCents > user.balanceCents) {
          throw new AppError(
            ErrorCode.INSUFFICIENT_WITHDRAWABLE_BALANCE,
            `Недостаточно доступных средств для вывода (доступно $${metrics.withdrawableBalance.toFixed(2)})`,
            422,
          );
        }

        user.balanceCents -= amountCents;
        user.frozenBalanceCents += amountCents;
        user.updatedAt = now;

        const tx: PaymentTransaction = {
          id: makeId('pay'),
          userId: user.id,
          type: 'withdrawal',
          method: data.method ?? 'bank_transfer_stub',
          status: 'pending',
          amountCents,
          currency: 'USD',
          destination: data.destination ?? 'Основной счёт',
          externalRef: `WD-${Date.now().toString(36).toUpperCase()}`,
          adminNote: null,
          reviewedBy: null,
          reviewedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        this.state.transactions.unshift(tx);
        this.appendLedger(
          user,
          'withdrawal_hold',
          -amountCents,
          tx.id,
          `Резервирование средств под заявку на вывод #${tx.externalRef}`,
          now,
        );
        this.persistStateNow();
        const updatedMetrics = this.computeUserPositionsAndMetrics(user, now).metrics;
        this.realtime.emit({ type: 'account_update', metrics: updatedMetrics });
        return { ...tx };
      },

      getPaymentStubSession: async (sessionId: string): Promise<PaymentStubSession> => {
        const user = this.requireAuthUser();
        const session = this.state.paymentSessions.find((s) => s.sessionId === sessionId && s.userId === user.id);
        if (!session) {
          throw new AppError(ErrorCode.PAYMENT_NOT_FOUND, 'Платёжная сессия не найдена', 404);
        }
        return { ...session };
      },

      completePaymentStubSession: async (
        sessionId: string,
        outcome: 'succeed' | 'fail' | 'cancel',
      ): Promise<PaymentTransaction> => {
        const user = this.requireAuthUser();
        const session = this.state.paymentSessions.find((s) => s.sessionId === sessionId && s.userId === user.id);
        if (!session) {
          throw new AppError(ErrorCode.PAYMENT_NOT_FOUND, 'Платёжная сессия не найдена', 404);
        }
        const tx = this.state.transactions.find((t) => t.id === session.paymentId);
        if (!tx) {
          throw new AppError(ErrorCode.PAYMENT_NOT_FOUND, 'Транзакция не найдена', 404);
        }
        if (session.status !== 'pending' || tx.status !== 'pending') {
          throw new AppError(ErrorCode.PAYMENT_ALREADY_PROCESSED, 'Платёж уже обработан', 409);
        }

        const now = Date.now();
        const eventType =
          outcome === 'succeed'
            ? 'payment.succeeded'
            : outcome === 'fail'
              ? 'payment.failed'
              : 'payment.cancelled';
        const eventId = makeId('evt');
        const payloadString = `${eventId}:${eventType}:${tx.id}:${session.sessionId}:${tx.amountCents}:${tx.currency}:${now}`;
        const signature = await signHmacSha256(DEMO_WEBHOOK_SECRET, payloadString);
        const webhookEvent: PaymentWebhookEvent = {
          eventId,
          eventType,
          paymentId: tx.id,
          sessionId: session.sessionId,
          amountCents: tx.amountCents,
          currency: tx.currency,
          timestamp: now,
          signature,
        };
        const verified = await verifyHmacSha256(DEMO_WEBHOOK_SECRET, payloadString, webhookEvent.signature);
        if (!verified) {
          throw new AppError(ErrorCode.INVALID_WEBHOOK_SIGNATURE, 'Ошибка проверки подписи вебхука', 401);
        }

        if (outcome === 'succeed') {
          session.status = 'completed';
          tx.status = 'completed';
          tx.updatedAt = now;
          user.balanceCents += tx.amountCents;
          user.updatedAt = now;
          this.appendLedger(
            user,
            'deposit',
            tx.amountCents,
            tx.id,
            `Пополнение счёта (${tx.externalRef})`,
            now,
          );
          this.realtime.emit({
            type: 'notification',
            level: 'info',
            title: 'Депозит зачислен',
            message: `На баланс зачислено $${(tx.amountCents / 100).toFixed(2)}`,
            timestamp: now,
          });
        } else if (outcome === 'fail') {
          session.status = 'failed';
          tx.status = 'failed';
          tx.updatedAt = now;
        } else {
          session.status = 'cancelled';
          tx.status = 'cancelled';
          tx.updatedAt = now;
        }

        this.persistStateNow();
        const metrics = this.computeUserPositionsAndMetrics(user, now).metrics;
        this.realtime.emit({ type: 'account_update', metrics });
        return { ...tx };
      },

      listUsers: async (filter?: { query?: string; limit?: number }): Promise<AdminUserSummary[]> => {
        this.requireAdminUser();
        let list = this.state.users;
        if (filter?.query) {
          const q = filter.query.trim().toLowerCase();
          list = list.filter(
            (u) => u.email.toLowerCase().includes(q) || u.displayName.toLowerCase().includes(q),
          );
        }
        if (filter?.limit !== undefined) list = list.slice(0, filter.limit);
        return list.map((u) => ({
          ...toPublicUser(u),
          openPositionsCount: this.state.positions.filter((p) => p.userId === u.id && p.status === 'open').length,
          pendingWithdrawalsCount: this.state.transactions.filter(
            (t) => t.userId === u.id && t.type === 'withdrawal' && t.status === 'pending',
          ).length,
        }));
      },

      updateUser: async (userId: string, input: AdminUpdateUserInput): Promise<AdminUserSummary> => {
        const admin = this.requireAdminUser();
        const data = this.validateSchema(adminUpdateUserSchema, input);
        const target = this.state.users.find((u) => u.id === userId);
        if (!target) {
          throw new AppError(ErrorCode.NOT_FOUND, 'Пользователь не найден', 404);
        }
        const nextMc = data.marginCallLevelPct ?? target.marginCallLevelPct;
        const nextSo = data.stopOutLevelPct ?? target.stopOutLevelPct;
        if (nextSo >= nextMc) {
          throw new AppError(ErrorCode.VALIDATION_ERROR, 'Stop Out должен быть строго меньше Margin Call', 400);
        }
        if (data.status !== undefined) target.status = data.status;
        if (data.role !== undefined) target.role = data.role;
        if (data.leverage !== undefined) target.leverage = data.leverage;
        target.marginCallLevelPct = nextMc;
        target.stopOutLevelPct = nextSo;
        const now = Date.now();
        target.updatedAt = now;
        this.appendAudit(admin, 'user.update', 'user', target.id, { ...data }, now);
        this.persistStateNow();
        return {
          ...toPublicUser(target),
          openPositionsCount: this.state.positions.filter((p) => p.userId === target.id && p.status === 'open').length,
          pendingWithdrawalsCount: this.state.transactions.filter(
            (t) => t.userId === target.id && t.type === 'withdrawal' && t.status === 'pending',
          ).length,
        };
      },

      adjustUserBalance: async (userId: string, input: AdminAdjustBalanceInput): Promise<AdminUserSummary> => {
        const admin = this.requireAdminUser();
        const data = this.validateSchema(adminAdjustBalanceSchema, input);
        const target = this.state.users.find((u) => u.id === userId);
        if (!target) {
          throw new AppError(ErrorCode.NOT_FOUND, 'Пользователь не найден', 404);
        }
        const deltaCents = toCents(data.amountUsd);
        if (target.balanceCents + deltaCents < 0) {
          throw new AppError(ErrorCode.INSUFFICIENT_BALANCE, 'Баланс не может стать отрицательным', 422);
        }
        const now = Date.now();
        target.balanceCents += deltaCents;
        target.updatedAt = now;
        this.appendLedger(
          target,
          deltaCents >= 0 ? 'admin_credit' : 'admin_debit',
          deltaCents,
          null,
          data.reason,
          now,
        );
        this.appendAudit(
          admin,
          'user.adjust_balance',
          'user',
          target.id,
          { amountUsd: data.amountUsd, reason: data.reason },
          now,
        );
        this.persistStateNow();
        if (target.id === this.state.activeUserId) {
          const { metrics } = this.computeUserPositionsAndMetrics(target, now);
          this.realtime.emit({ type: 'account_update', metrics });
        }
        return toPublicUser(target);
      },

      createInstrument: async (input: CreateInstrumentInput): Promise<Instrument> => {
        const admin = this.requireAdminUser();
        const data = this.validateSchema(createInstrumentSchema, input);
        if (this.state.instruments.some((i) => i.symbol === data.symbol)) {
          throw new AppError(ErrorCode.INSTRUMENT_ALREADY_EXISTS, `Инструмент ${data.symbol} уже существует`, 409);
        }
        const now = Date.now();
        const instrument: Instrument = {
          symbol: data.symbol,
          name: data.name,
          assetClass: data.assetClass,
          baseCurrency: data.baseCurrency,
          quoteCurrency: data.quoteCurrency,
          digits: data.digits,
          contractSize: data.contractSize,
          minLot: data.minLot,
          maxLot: data.maxLot,
          lotStep: data.lotStep,
          maxLeverage: data.maxLeverage,
          spreadPoints: data.spreadPoints,
          commissionPerLotUsd: data.commissionPerLotUsd,
          swapLongPerLotUsd: data.swapLongPerLotUsd,
          swapShortPerLotUsd: data.swapShortPerLotUsd,
          baseSeedPrice: data.baseSeedPrice,
          volatilityAnnual: data.volatilityAnnual,
          tickIntervalMs: data.tickIntervalMs ?? TICK_INTERVAL_MS,
          feedEnabled: data.feedEnabled ?? true,
          tradingEnabled: data.tradingEnabled ?? true,
          priceFreeze: data.priceFreeze ?? false,
          createdAt: now,
          updatedAt: now,
        };
        this.state.instruments.push(instrument);
        this.state.basePrices[instrument.symbol] = instrument.baseSeedPrice;
        for (const tf of TIMEFRAMES) {
          const bars = generateHistoricalCandles(instrument, tf, INITIAL_SEED_BARS, now, instrument.baseSeedPrice);
          this.candleAggregator.seedCandles('global', instrument.symbol, tf, bars);
        }
        this.appendAudit(admin, 'instrument.create', 'instrument', instrument.symbol, { ...instrument }, now);
        this.persistStateNow();
        return { ...instrument };
      },

      updateInstrument: async (symbol: string, input: UpdateInstrumentInput): Promise<Instrument> => {
        const admin = this.requireAdminUser();
        const sym = symbol.trim().toUpperCase();
        const data = this.validateSchema(updateInstrumentSchema, input);
        const inst = this.state.instruments.find((i) => i.symbol === sym);
        if (!inst) {
          throw new AppError(ErrorCode.INSTRUMENT_NOT_FOUND, `Инструмент ${sym} не найден`, 404);
        }
        const now = Date.now();
        Object.assign(inst, data, { updatedAt: now });
        this.appendAudit(admin, 'instrument.update', 'instrument', sym, { ...data }, now);
        this.persistStateNow();
        return { ...inst };
      },

      deleteInstrument: async (symbol: string): Promise<{ deleted: boolean }> => {
        const admin = this.requireAdminUser();
        const sym = symbol.trim().toUpperCase();
        const idx = this.state.instruments.findIndex((i) => i.symbol === sym);
        if (idx === -1) {
          throw new AppError(ErrorCode.INSTRUMENT_NOT_FOUND, `Инструмент ${sym} не найден`, 404);
        }
        this.state.instruments.splice(idx, 1);
        delete this.state.basePrices[sym];
        this.appendAudit(admin, 'instrument.delete', 'instrument', sym, {}, Date.now());
        this.persistStateNow();
        return { deleted: true };
      },

      listModifiers: async (filter?: {
        symbol?: string;
        scope?: ModifierScope;
        status?: ModifierStatus;
      }): Promise<QuoteModifier[]> => {
        this.requireAdminUser();
        let list = this.state.modifiers;
        if (filter?.symbol) {
          const sym = filter.symbol.trim().toUpperCase();
          list = list.filter((m) => m.symbol === sym);
        }
        if (filter?.scope) list = list.filter((m) => m.scope === filter.scope);
        if (filter?.status) list = list.filter((m) => m.status === filter.status);
        return [...list].sort((a, b) => b.createdAt - a.createdAt).map((m) => ({ ...m }));
      },

      createModifier: async (input: CreateQuoteModifierInput): Promise<QuoteModifier> => {
        const admin = this.requireAdminUser();
        const data = this.validateSchema(createQuoteModifierSchema, input);
        const inst = this.state.instruments.find((i) => i.symbol === data.symbol);
        if (!inst) {
          throw new AppError(ErrorCode.INSTRUMENT_NOT_FOUND, `Инструмент ${data.symbol} не найден`, 404);
        }
        if (data.scope === 'user') {
          const targetExists = this.state.users.some((u) => u.id === data.targetUserId);
          if (!targetExists) {
            throw new AppError(ErrorCode.NOT_FOUND, 'Целевой пользователь не найден', 404);
          }
        }
        const now = Date.now();
        const startsAt = data.startsAt ?? now;
        const status: ModifierStatus = startsAt > now ? 'scheduled' : 'active';
        const modifier: QuoteModifier = {
          id: makeId('mod'),
          symbol: data.symbol,
          scope: data.scope,
          targetUserId: data.scope === 'user' ? (data.targetUserId ?? null) : null,
          overrideGlobal: data.overrideGlobal ?? false,
          status,
          startsAt,
          endsAt: data.endsAt ?? null,
          createdBy: admin.id,
          note: data.note ?? null,
          createdAt: now,
          updatedAt: now,
          type: data.type,
          config: data.config,
        } as QuoteModifier;
        this.state.modifiers.unshift(modifier);
        this.appendAudit(admin, 'modifier.create', 'modifier', modifier.id, { ...modifier }, now);
        this.persistStateNow();
        return { ...modifier };
      },

      updateModifier: async (modifierId: string, input: UpdateQuoteModifierInput): Promise<QuoteModifier> => {
        const admin = this.requireAdminUser();
        const data = this.validateSchema(updateQuoteModifierSchema, input);
        const mod = this.state.modifiers.find((m) => m.id === modifierId);
        if (!mod) {
          throw new AppError(ErrorCode.MODIFIER_NOT_FOUND, 'Модификатор не найден', 404);
        }
        const now = Date.now();
        if (data.status !== undefined) mod.status = data.status;
        if (data.overrideGlobal !== undefined) mod.overrideGlobal = data.overrideGlobal;
        if (data.endsAt !== undefined) mod.endsAt = data.endsAt;
        if (data.note !== undefined) mod.note = data.note;
        mod.updatedAt = now;
        this.appendAudit(admin, 'modifier.update', 'modifier', mod.id, { ...data }, now);
        this.persistStateNow();
        return { ...mod };
      },

      deleteModifier: async (modifierId: string): Promise<{ deleted: boolean }> => {
        const admin = this.requireAdminUser();
        const idx = this.state.modifiers.findIndex((m) => m.id === modifierId);
        if (idx === -1) {
          throw new AppError(ErrorCode.MODIFIER_NOT_FOUND, 'Модификатор не найден', 404);
        }
        this.state.modifiers.splice(idx, 1);
        this.appendAudit(admin, 'modifier.delete', 'modifier', modifierId, {}, Date.now());
        this.persistStateNow();
        return { deleted: true };
      },

      listWithdrawals: async (filter?: { status?: PaymentStatus }): Promise<WithdrawalQueueItem[]> => {
        this.requireAdminUser();
        let txs = this.state.transactions.filter((t) => t.type === 'withdrawal');
        if (filter?.status) txs = txs.filter((t) => t.status === filter.status);
        return txs.map((tx) => {
          const u = this.state.users.find((x) => x.id === tx.userId);
          return {
            transaction: { ...tx },
            user: u
              ? {
                  id: u.id,
                  email: u.email,
                  displayName: u.displayName,
                  balanceCents: u.balanceCents,
                  frozenBalanceCents: u.frozenBalanceCents,
                }
              : {
                  id: tx.userId,
                  email: 'unknown@demo.local',
                  displayName: 'Unknown',
                  balanceCents: 0,
                  frozenBalanceCents: 0,
                },
          };
        });
      },

      reviewWithdrawal: async (paymentId: string, input: ReviewWithdrawalInput): Promise<PaymentTransaction> => {
        const admin = this.requireAdminUser();
        const data = this.validateSchema(reviewWithdrawalSchema, input);
        const tx = this.state.transactions.find((t) => t.id === paymentId && t.type === 'withdrawal');
        if (!tx) {
          throw new AppError(ErrorCode.PAYMENT_NOT_FOUND, 'Заявка на вывод не найдена', 404);
        }
        if (tx.status !== 'pending') {
          throw new AppError(ErrorCode.WITHDRAWAL_NOT_PENDING, 'Заявка уже обработана', 409);
        }
        const user = this.state.users.find((u) => u.id === tx.userId);
        if (!user) {
          throw new AppError(ErrorCode.NOT_FOUND, 'Пользователь заявки не найден', 404);
        }
        const now = Date.now();
        tx.reviewedBy = admin.id;
        tx.reviewedAt = now;
        tx.adminNote = data.note ?? null;
        tx.updatedAt = now;

        if (data.action === 'approve') {
          tx.status = 'completed';
          user.frozenBalanceCents = Math.max(0, user.frozenBalanceCents - tx.amountCents);
          user.updatedAt = now;
          this.appendLedger(
            user,
            'withdrawal_complete',
            0,
            tx.id,
            `Вывод одобрен администратором (${tx.externalRef})`,
            now,
          );
        } else {
          tx.status = 'rejected';
          user.frozenBalanceCents = Math.max(0, user.frozenBalanceCents - tx.amountCents);
          user.balanceCents += tx.amountCents;
          user.updatedAt = now;
          this.appendLedger(
            user,
            'withdrawal_release',
            tx.amountCents,
            tx.id,
            `Возврат средств: заявка на вывод отклонена${data.note ? ` (${data.note})` : ''}`,
            now,
          );
        }

        this.appendAudit(admin, 'withdrawal.review', 'payment', tx.id, { ...data }, now);
        this.persistStateNow();
        if (user.id === this.state.activeUserId) {
          const { metrics } = this.computeUserPositionsAndMetrics(user, now);
          this.realtime.emit({ type: 'account_update', metrics });
        }
        return { ...tx };
      },

      listAuditLogs: async (filter?: {
        actorUserId?: string;
        targetType?: string;
        limit?: number;
      }): Promise<AuditLogEntry[]> => {
        this.requireAdminUser();
        let list = this.state.auditLogs;
        if (filter?.actorUserId) list = list.filter((l) => l.actorUserId === filter.actorUserId);
        if (filter?.targetType) list = list.filter((l) => l.targetType === filter.targetType);
        if (filter?.limit !== undefined) list = list.slice(0, filter.limit);
        return list.map((l) => ({ ...l, payload: { ...l.payload } }));
      },
    };
  }
}
