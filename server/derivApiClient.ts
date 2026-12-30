import WebSocket from 'ws';
import {
  getDerivApiToken,
  getDerivAppIdConfig,
  getDerivRestBaseUrl,
  isDerivAutonomyAllowed,
  isDerivRealAccountAllowed,
  isDerivTradingEnabled,
} from './derivConfig';

export type DerivTradeOrigin = 'MANUAL' | 'AUTONOMOUS';

export interface DerivTradeSettings {
  symbol: string;
  stake: number;
  duration: number;
  durationUnit: 't';
  maxTradesPerDay: number;
  maxDailyLoss: number;
  maxOpenContracts: number;
}

export interface DerivTradeRecord {
  id: string;
  origin: DerivTradeOrigin;
  symbol: string;
  direction: 'CALL' | 'PUT';
  stake: number;
  duration: number;
  durationUnit: 't';
  signalCandleTime: string | null;
  createdAt: string;
  status: 'BOUGHT' | 'OPEN' | 'WON' | 'LOST' | 'ERROR';
  contractId?: number;
  transactionId?: number;
  buyPrice?: number;
  payout?: number;
  profit?: number;
  error?: string;
}

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export const DEFAULT_DERIV_TRADE_SETTINGS: DerivTradeSettings = {
  symbol: 'R_75',
  stake: 1,
  duration: 5,
  durationUnit: 't',
  maxTradesPerDay: 5,
  maxDailyLoss: 5,
  maxOpenContracts: 1,
};

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

export function sanitizeTradeSettings(input: unknown): DerivTradeSettings {
  const raw = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const symbol = typeof raw.symbol === 'string' && /^[A-Za-z0-9_]+$/.test(raw.symbol)
    ? raw.symbol
    : DEFAULT_DERIV_TRADE_SETTINGS.symbol;
  return {
    symbol,
    stake: Number(clampNumber(raw.stake, 1, 0.35, 1000).toFixed(2)),
    duration: Math.round(clampNumber(raw.duration, 5, 1, 10)),
    durationUnit: 't',
    maxTradesPerDay: Math.round(clampNumber(raw.maxTradesPerDay, 5, 1, 20)),
    maxDailyLoss: Number(clampNumber(raw.maxDailyLoss, 5, 0.35, 500).toFixed(2)),
    maxOpenContracts: Math.round(clampNumber(raw.maxOpenContracts, 1, 1, 3)),
  };
}

export function isDerivDemoConfirmationValid(value: unknown): boolean {
  return value === 'OPERAR_DEMO';
}

class DerivApiClient {
  private ws: WebSocket | null = null;
  private opening: Promise<void> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pending = new Map<number, PendingRequest>();
  private reqId = 0;
  private stopped = false;
  private authorized = false;
  private connectedAt: string | null = null;
  private lastError: string | null = null;
  private account: { loginid: string; currency: string; isVirtual: boolean; scopes: string[] } | null = null;
  private balance: { amount: number; currency: string; loginid: string; at: string } | null = null;
  private ticks = new Map<string, { symbol: string; quote: number; epoch: number; at: string }>();
  private tickSubscriptions = new Map<string, string>();
  private settings = { ...DEFAULT_DERIV_TRADE_SETTINGS };
  private autonomousEnabled = false;
  private tradingSessionEnabled = false;
  private trades: DerivTradeRecord[] = [];
  private executedSignals = new Set<string>();
  private openContracts = new Map<number, string>();
  private executionQueue: Promise<unknown> = Promise.resolve();

  start(): void {
    if (!getDerivApiToken()) {
      this.lastError = 'DERIV_API_TOKEN no está configurado en el entorno del servidor.';
      return;
    }
    this.stopped = false;
    void this.connect();
  }

  getStatus() {
    const open = this.ws?.readyState === WebSocket.OPEN;
    return {
      configured: Boolean(getDerivApiToken()),
      connected: Boolean(open),
      authorized: Boolean(open && this.authorized),
      connectedAt: this.connectedAt,
      account: this.authorized && this.account ? this.account : null,
      balance: this.authorized ? this.balance : null,
      ticks: Array.from(this.ticks.values()),
      lastError: this.lastError,
      tradingConfigured: isDerivTradingEnabled(),
      tradingEnabled: isDerivTradingEnabled() && this.tradingSessionEnabled,
      autonomyAllowed: isDerivAutonomyAllowed(),
      realAccountAllowed: isDerivRealAccountAllowed(),
      autonomousEnabled: this.autonomousEnabled,
      settings: this.settings,
      trades: this.trades.slice(0, 40),
      openContracts: this.openContracts.size,
    };
  }

  setTradingEnabled(enabled: boolean): void {
    this.tradingSessionEnabled = false;
    this.autonomousEnabled = false;
    if (!enabled) return;
    if (!isDerivTradingEnabled()) {
      throw new Error('Configura DERIV_ENABLE_TRADING=true en .env y reinicia el servidor.');
    }
    const status = this.getStatus();
    if (!status.authorized) throw new Error(status.lastError || 'Deriv no está autorizado.');
    if (!status.account?.isVirtual) {
      throw new Error('Solo se permite activar trading con una cuenta demo. No se habilitará una cuenta real.');
    }
    if (!status.account.scopes.includes('read') || !status.account.scopes.includes('trade')) {
      throw new Error('El token Deriv necesita los permisos read y trade.');
    }
    this.tradingSessionEnabled = true;
  }

  async subscribeTicks(symbol: string): Promise<void> {
    await this.ensureTick(symbol);
  }

  configure(settings: DerivTradeSettings, enabled: boolean): void {
    if (enabled && !this.getStatus().tradingEnabled) {
      throw new Error('Primero activa trading demo en el panel.');
    }
    if (enabled && !isDerivAutonomyAllowed()) {
      throw new Error('Configura DERIV_AUTONOMOUS_ENABLED=true en .env y reinicia el servidor.');
    }
    const status = this.getStatus();
    if (!status.authorized) throw new Error(status.lastError || 'Deriv no está autorizado.');
    if (!status.account?.isVirtual && !isDerivRealAccountAllowed()) {
      throw new Error('Cuenta real detectada. La activación requiere DERIV_ALLOW_REAL=true.');
    }
    if (enabled && !status.account?.scopes.includes('trade')) {
      throw new Error('El token Deriv necesita los permisos read y trade.');
    }
    this.settings = settings;
    this.autonomousEnabled = enabled;
  }

  async buyContract(input: {
    symbol: string;
    direction: 'CALL' | 'PUT';
    origin: DerivTradeOrigin;
    signalKey?: string;
    signalCandleTime?: string | null;
  }): Promise<DerivTradeRecord> {
    const result = this.executionQueue.then(() => this.executeBuy(input));
    this.executionQueue = result.catch(() => undefined);
    return result;
  }

  private async ensureTick(symbol: string): Promise<void> {
    if (this.tickSubscriptions.has(symbol)) return;
    this.tickSubscriptions.set(symbol, '');
    try {
      const response = await this.request({ ticks: symbol, subscribe: 1 });
      if (response.subscription?.id) this.tickSubscriptions.set(symbol, String(response.subscription.id));
    } catch (error) {
      this.tickSubscriptions.delete(symbol);
      throw error;
    }
  }

  private scheduleReconnect(delayMs = 5_000): void {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delayMs);
  }

  private async connect(): Promise<void> {
    if (this.stopped || this.opening || (this.ws?.readyState === WebSocket.OPEN && this.authorized)) return;
    const token = getDerivApiToken();
    if (!token) return;
    this.opening = this.openAndAuthorize(token).finally(() => { this.opening = null; });
    return this.opening;
  }

  private async openAndAuthorize(token: string): Promise<void> {
    const app = getDerivAppIdConfig();
    if (!app.appIdValid) {
      this.lastError = 'DERIV_APP_ID debe ser el UUID de la aplicación PAT de Deriv.';
      this.scheduleReconnect(60_000);
      return;
    }
    const headers = { Authorization: `Bearer ${token}`, 'Deriv-App-ID': app.effectiveAppId };
    try {
      const response = await fetch(`${getDerivRestBaseUrl()}/trading/v1/options/accounts`, {
        headers,
        signal: AbortSignal.timeout(12_000),
      });
      const text = await response.text();
      let payload: any = null;
      try { payload = JSON.parse(text); } catch { /* non-JSON error body */ }
      if (!response.ok) {
        const remote = String(payload?.errors?.[0]?.message || text.slice(0, 160) || 'Error de autorización').trim();
        if (response.status === 401) throw new Error(`Token Deriv rechazado (401): ${remote}. Genera un token demo PAT vigente.`);
        throw new Error(`API Deriv (${response.status}): ${remote}`);
      }
      const accounts = Array.isArray(payload?.data) ? payload.data : [];
      const demo = accounts.find((item: any) =>
        item?.status === 'active' && (item?.account_type === 'demo' || /^VRTC/i.test(String(item?.account_id || '')))
      );
      if (!demo?.account_id) {
        throw new Error('No hay una cuenta demo activa para generar el OTP. No se abre el canal real.');
      }
      this.account = {
        loginid: String(demo.account_id),
        currency: String(demo.currency || 'USD'),
        isVirtual: true,
        // GET /accounts requires the trade scope on the current Options API.
        scopes: ['read', 'trade'],
      };
      this.balance = {
        amount: Number(demo.balance || 0),
        currency: String(demo.currency || 'USD'),
        loginid: String(demo.account_id),
        at: new Date().toISOString(),
      };
      const otpResponse = await fetch(
        `${getDerivRestBaseUrl()}/trading/v1/options/accounts/${encodeURIComponent(this.account.loginid)}/otp`,
        { method: 'POST', headers, signal: AbortSignal.timeout(12_000) }
      );
      const otp: any = await otpResponse.json().catch(() => null);
      if (!otpResponse.ok) {
        throw new Error(`OTP Deriv (${otpResponse.status}): ${otp?.errors?.[0]?.message || 'No se pudo generar el OTP'}`);
      }
      const wsUrl = new URL(String(otp?.data?.url || ''));
      if (
        wsUrl.protocol !== 'wss:' || wsUrl.hostname !== 'api.derivws.com' ||
        !/^\/trading\/v1\/options\/ws\/demo\/?$/.test(wsUrl.pathname) || !wsUrl.searchParams.get('otp')
      ) {
        throw new Error('Deriv devolvió una URL de WebSocket demo inválida.');
      }
      await this.openAccountSocket(wsUrl.toString());
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error conectando con Deriv.';
      this.lastError = message;
      console.warn(`[Deriv] ${message}`);
      this.scheduleReconnect(/Token Deriv|DERIV_APP_ID/.test(message) ? 60_000 : 5_000);
    }
  }

  private openAccountSocket(wsUrl: string): Promise<void> {
    return new Promise((resolve) => {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      this.authorized = false;
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        resolve();
      };
      const timeout = setTimeout(() => {
        this.lastError = 'Deriv no abrió el WebSocket demo autenticado en 12 segundos.';
        ws.terminate();
        settle();
      }, 12_000);

      ws.on('open', () => {
        this.connectedAt = new Date().toISOString();
        this.authorized = true;
        this.lastError = null;
        console.info('[Deriv] Cuenta DEMO conectada por OTP.');
        this.sendOn(ws, { balance: 1, subscribe: 1 });
        for (const symbol of this.tickSubscriptions.keys()) {
          this.sendOn(ws, { ticks: symbol, subscribe: 1 });
        }
        settle();
      });

      ws.on('message', (raw) => {
        let data: any;
        try { data = JSON.parse(raw.toString()); } catch { return; }
        const req = this.pending.get(Number(data.req_id));
        if (data.error) {
          const message = String(data.error.message || 'Deriv rechazó la solicitud.');
          console.warn(`[Deriv] ${String(data.error.code || 'API')}: ${message}`);
          if (req) {
            clearTimeout(req.timer);
            this.pending.delete(Number(data.req_id));
            req.reject(new Error(message));
          }
          return;
        }
        if (data.msg_type === 'balance' && data.balance) {
          this.balance = {
            amount: Number(data.balance.balance),
            currency: String(data.balance.currency || ''),
            loginid: String(data.balance.loginid || ''),
            at: new Date().toISOString(),
          };
        }
        if (data.msg_type === 'tick' && data.tick) {
          const symbol = String(data.tick.symbol || '');
          this.ticks.set(symbol, {
            symbol,
            quote: Number(data.tick.quote),
            epoch: Number(data.tick.epoch),
            at: new Date().toISOString(),
          });
          if (data.subscription?.id) this.tickSubscriptions.set(symbol, String(data.subscription.id));
        }
        if (data.msg_type === 'proposal_open_contract' && data.proposal_open_contract) {
          this.updateOpenContract(data.proposal_open_contract);
        }
        if (req) {
          clearTimeout(req.timer);
          this.pending.delete(Number(data.req_id));
          req.resolve(data);
        }
      });

      ws.on('error', () => {
        this.lastError = 'Error en el WebSocket demo de Deriv; se solicitará un OTP nuevo.';
      });
      ws.on('close', () => {
        this.authorized = false;
        this.ws = null;
        for (const [id, req] of this.pending) {
          clearTimeout(req.timer);
          req.reject(new Error('La conexión con Deriv se cerró antes de responder.'));
          this.pending.delete(id);
        }
        settle();
        this.scheduleReconnect();
      });
    });
  }

  private sendOn(ws: WebSocket, payload: Record<string, unknown>): void {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
  }

  private async request(payload: Record<string, unknown>, timeoutMs = 12_000): Promise<any> {
    await this.connect();
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.authorized) {
      throw new Error(this.lastError || 'Deriv aún no está autorizado. Revisa el token y vuelve a intentarlo.');
    }
    const id = ++this.reqId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Deriv agotó el tiempo de respuesta.'));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.sendOn(this.ws!, { ...payload, req_id: id });
    });
  }

  private async executeBuy(input: {
    symbol: string;
    direction: 'CALL' | 'PUT';
    origin: DerivTradeOrigin;
    signalKey?: string;
    signalCandleTime?: string | null;
  }): Promise<DerivTradeRecord> {
    await this.connect();
    const status = this.getStatus();
    if (!status.authorized) throw new Error(status.lastError || 'Deriv no está autorizado.');
    if (!this.getStatus().tradingEnabled) throw new Error('El trading demo no está habilitado en el panel.');
    if (!status.account?.isVirtual && !isDerivRealAccountAllowed()) {
      throw new Error('La cuenta no es demo. El trading real requiere DERIV_ALLOW_REAL=true.');
    }
    if (!status.account?.scopes.includes('trade')) {
      throw new Error('El token de Deriv no tiene el permiso trade.');
    }
    if (input.origin === 'AUTONOMOUS' && (!isDerivAutonomyAllowed() || !this.autonomousEnabled)) {
      throw new Error('La operación autónoma no está habilitada.');
    }
    if (input.signalKey && this.executedSignals.has(input.signalKey)) {
      throw new Error('Esta señal ya fue procesada; no se duplicará la operación.');
    }
    const today = new Date().toISOString().slice(0, 10);
    const todayTrades = this.trades.filter((t) => t.createdAt.startsWith(today));
    if (todayTrades.length >= this.settings.maxTradesPerDay) {
      if (input.origin === 'AUTONOMOUS') this.autonomousEnabled = false;
      throw new Error('Se alcanzó el máximo diario de operaciones.');
    }
    const dailyPnl = todayTrades.reduce((sum, t) => sum + (t.profit || 0), 0);
    if (dailyPnl <= -this.settings.maxDailyLoss) {
      if (input.origin === 'AUTONOMOUS') this.autonomousEnabled = false;
      throw new Error('Se alcanzó el límite de pérdida diaria. Autonomía detenida.');
    }
    if (this.openContracts.size >= this.settings.maxOpenContracts) {
      throw new Error('Se alcanzó el máximo de contratos abiertos.');
    }
    if (this.balance && this.balance.amount < this.settings.stake) {
      throw new Error('Saldo insuficiente para el stake configurado.');
    }
    if (input.origin === 'AUTONOMOUS' && input.symbol !== this.settings.symbol) {
      throw new Error('El símbolo de la señal no coincide con el símbolo autónomo configurado.');
    }

    await this.ensureTick(input.symbol);
    const tick = this.ticks.get(input.symbol);
    if (!tick || Date.now() - new Date(tick.at).getTime() > 20_000) {
      throw new Error('No hay un tick reciente del símbolo; compra bloqueada.');
    }
    if (input.signalKey) this.executedSignals.add(input.signalKey);
    try {
      const proposal = await this.request({
        proposal: 1,
        amount: this.settings.stake,
        basis: 'stake',
        contract_type: input.direction,
        currency: this.balance?.currency || String(this.account?.currency || 'USD'),
        duration: this.settings.duration,
        duration_unit: 't',
        underlying_symbol: input.symbol,
      });
      const proposalId = proposal.proposal?.id;
      const askPrice = Number(proposal.proposal?.ask_price);
      if (!proposalId || !Number.isFinite(askPrice) || askPrice > this.settings.stake + 0.01) {
        throw new Error('La propuesta de Deriv no tiene un ID/precio válido para el stake configurado.');
      }
      const bought = await this.request({ buy: proposalId, price: this.settings.stake });
      const record: DerivTradeRecord = {
        id: `deriv-${bought.buy?.contract_id || Date.now()}`,
        origin: input.origin,
        symbol: input.symbol,
        direction: input.direction,
        stake: this.settings.stake,
        duration: this.settings.duration,
        durationUnit: 't',
        signalCandleTime: input.signalCandleTime || null,
        createdAt: new Date().toISOString(),
        status: 'BOUGHT',
        contractId: Number(bought.buy?.contract_id),
        transactionId: Number(bought.buy?.transaction_id),
        buyPrice: Number(bought.buy?.buy_price),
        payout: Number(bought.buy?.payout),
      };
      this.trades.unshift(record);
      this.trades = this.trades.slice(0, 100);
      if (record.contractId) {
        this.openContracts.set(record.contractId, record.id);
        record.status = 'OPEN';
        await this.request({ proposal_open_contract: 1, contract_id: record.contractId, subscribe: 1 });
      }
      console.info(`[Deriv] Compra ${input.origin}: contrato ${record.contractId}, stake ${record.stake}.`);
      return record;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error comprando contrato.';
      this.trades.unshift({
        id: `deriv-error-${Date.now()}`,
        origin: input.origin,
        symbol: input.symbol,
        direction: input.direction,
        stake: this.settings.stake,
        duration: this.settings.duration,
        durationUnit: 't',
        signalCandleTime: input.signalCandleTime || null,
        createdAt: new Date().toISOString(),
        status: 'ERROR',
        error: message,
      });
      throw error;
    }
  }

  private updateOpenContract(contract: any): void {
    const contractId = Number(contract.contract_id);
    const tradeId = this.openContracts.get(contractId);
    if (!tradeId) return;
    const trade = this.trades.find((t) => t.id === tradeId);
    if (!trade) return;
    trade.profit = Number(contract.profit || 0);
    if (Number(contract.is_sold) === 1) {
      trade.status = trade.profit > 0 ? 'WON' : 'LOST';
      this.openContracts.delete(contractId);
    }
  }

  stop(): void {
    this.tradingSessionEnabled = false;
    this.stopped = true;
    this.autonomousEnabled = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    for (const [id, request] of this.pending) {
      clearTimeout(request.timer);
      request.reject(new Error('Servidor detenido.'));
      this.pending.delete(id);
    }
    this.ws?.close();
    this.ws = null;
    this.authorized = false;
  }
}

export const derivApiClient = new DerivApiClient();

