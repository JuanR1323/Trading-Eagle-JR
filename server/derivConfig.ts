export const DERIV_API_BASE_URL = 'https://api.derivws.com';
export const DERIV_PUBLIC_WS_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';

/** Public market-data WebSocket. It does not carry account credentials or app_id. */
export function getDerivWebSocketUrl(): string {
  return DERIV_PUBLIC_WS_URL;
}

export function getDerivRestBaseUrl(): string {
  return DERIV_API_BASE_URL;
}

export function getDerivApiToken(): string {
  return (process.env.DERIV_API_TOKEN || '').trim();
}

export function isDerivTradingEnabled(): boolean {
  return process.env.DERIV_ENABLE_TRADING === 'true';
}

export function isDerivAutonomyAllowed(): boolean {
  return process.env.DERIV_AUTONOMOUS_ENABLED === 'true';
}

export function isDerivRealAccountAllowed(): boolean {
  return process.env.DERIV_ALLOW_REAL === 'true';
}

export interface DerivAppIdConfig {
  configuredAppId: string;
  effectiveAppId: string;
  appIdValid: boolean;
}

export function getDerivAppIdConfig(): DerivAppIdConfig {
  const configuredAppId = (process.env.DERIV_APP_ID || '').trim();
  // The current Options API identifies PAT applications with a UUID, not a numeric v3 app_id.
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const appIdValid = uuid.test(configuredAppId);

  return {
    configuredAppId,
    effectiveAppId: appIdValid ? configuredAppId : '',
    appIdValid,
  };
}
