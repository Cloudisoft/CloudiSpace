import {
  type AvailableNumber,
  type AvailableNumberSearchParams,
  type ImportNumberInput,
  type ProviderBalance,
  type TelephonyNumberInfo,
  type TelephonyNumberProviderAdapter,
  type TelephonyNumberStatus,
  TelephonyProviderError,
  TelephonyProviderNotConfiguredError,
} from './types.js';

const PLIVO_API_BASE = 'https://api.plivo.com/v1/Account';
/** Plivo's own maximum for its list endpoints. */
const PAGE_SIZE = 20;

interface PlivoAccountNumber {
  number: string;
  alias?: string | null;
  voice_enabled?: boolean;
  sms_enabled?: boolean;
}

interface PlivoAvailableNumber {
  number: string;
  city?: string | null;
  region?: string | null;
  country?: string | null;
  monthly_rental_rate?: string | null;
  voice_enabled?: boolean;
  sms_enabled?: boolean;
}

/** Plivo writes numbers as bare digits; the rest of the app uses E.164. */
const toE164 = (number: string): string => `+${number.replace(/\D/g, '')}`;
const toPlivoNumber = (e164: string): string => e164.replace(/\D/g, '');

/** The 140, 1600 and 1601 series only place calls - they can't receive any
 * (https://www.plivo.com/docs/voice/concepts/india-calling). */
export function isIndiaOutboundOnlySeries(e164: string): boolean {
  return /^\+91(140|160)/.test(e164);
}

function toNumberInfo(n: PlivoAccountNumber): TelephonyNumberInfo {
  const phoneNumber = toE164(n.number);
  const voice = n.voice_enabled ?? true;
  return {
    providerNumberId: toPlivoNumber(n.number),
    phoneNumber,
    friendlyName: n.alias ?? null,
    capabilities: { voiceInbound: voice && !isIndiaOutboundOnlySeries(phoneNumber), voiceOutbound: voice, sms: Boolean(n.sms_enabled) },
  };
}

/**
 * Plivo's REST API for numbers and account status, authenticated with the
 * organization's Auth ID and Auth Token. Used for calls within India.
 * Renting an Indian number needs an accepted KYC compliance application on
 * the Plivo account; Plivo's own refusal is passed on when it is missing.
 */
export class PlivoProvider implements TelephonyNumberProviderAdapter {
  readonly key = 'plivo' as const;
  readonly name = 'Plivo';
  readonly isManualOnly = false;
  private readonly authId: string | undefined;
  private readonly authToken: string | undefined;

  constructor(authId: string | undefined = process.env.PLIVO_AUTH_ID, authToken: string | undefined = process.env.PLIVO_AUTH_TOKEN) {
    this.authId = authId?.trim() || undefined;
    this.authToken = authToken?.trim() || undefined;
  }

  get isConfigured(): boolean {
    return Boolean(this.authId && this.authToken);
  }

  private async request(path: string, init: { method?: string; body?: unknown; credentials?: { authId: string; authToken: string } } = {}): Promise<Response> {
    const authId = init.credentials?.authId ?? this.authId;
    const authToken = init.credentials?.authToken ?? this.authToken;
    if (!authId || !authToken) {
      throw new TelephonyProviderNotConfiguredError('Plivo is not connected for this organization. Add an Auth ID and Auth Token under Phone Providers.');
    }
    try {
      return await fetch(`${PLIVO_API_BASE}/${encodeURIComponent(authId)}/${path}`, {
        method: init.method ?? 'GET',
        headers: {
          Authorization: `Basic ${Buffer.from(`${authId}:${authToken}`).toString('base64')}`,
          ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      });
    } catch (err) {
      throw new TelephonyProviderError('Failed to reach the Plivo API.', err);
    }
  }

  private async json<T>(res: Response, what: string): Promise<T> {
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new TelephonyProviderError(`Plivo ${what} failed (${res.status}): ${body.slice(0, 500)}`);
    }
    return (await res.json()) as T;
  }

  async connect(credentials: Record<string, string>): Promise<void> {
    if (!credentials.auth_id || !credentials.auth_token) {
      throw new TelephonyProviderNotConfiguredError('An Auth ID and Auth Token are required to connect Plivo.');
    }
    const res = await this.request('', { credentials: { authId: credentials.auth_id, authToken: credentials.auth_token } });
    await this.json(res, 'credential check');
  }

  /** Stateless API: nothing to tear down, and no number is ever released. */
  async disconnect(): Promise<void> {
    return;
  }

  async listNumbers(): Promise<TelephonyNumberInfo[]> {
    const numbers: TelephonyNumberInfo[] = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
      // eslint-disable-next-line no-await-in-loop
      const page = await this.json<{ objects?: PlivoAccountNumber[]; meta?: { next?: string | null } }>(
        // eslint-disable-next-line no-await-in-loop
        await this.request(`Number/?limit=${PAGE_SIZE}&offset=${offset}`),
        'number list request',
      );
      numbers.push(...(page.objects ?? []).map(toNumberInfo));
      if (!page.meta?.next || !page.objects?.length) return numbers;
    }
  }

  async importNumber(input: ImportNumberInput): Promise<TelephonyNumberInfo> {
    if (!input.providerNumberId) throw new TelephonyProviderError('A Plivo phone number is required to import a single number.');
    const res = await this.request(`Number/${toPlivoNumber(input.providerNumberId)}/`);
    return toNumberInfo(await this.json<PlivoAccountNumber>(res, 'get-number request'));
  }

  /** Plivo's Lookup is a separately billed product, so this checks that the
   * number is on the account - the condition that decides whether it can call. */
  async validateNumber(e164: string): Promise<boolean> {
    return (await this.getNumberStatus(toPlivoNumber(e164))) === 'active';
  }

  async getNumberStatus(providerNumberId: string): Promise<TelephonyNumberStatus> {
    const res = await this.request(`Number/${toPlivoNumber(providerNumberId)}/`);
    if (res.status === 404) return 'inactive';
    await this.json(res, 'get-number-status request');
    return 'active';
  }

  async searchAvailableNumbers(params: AvailableNumberSearchParams): Promise<AvailableNumber[]> {
    const query = new URLSearchParams({ country_iso: params.country, services: 'voice', limit: String(Math.min(params.limit ?? PAGE_SIZE, PAGE_SIZE)) });
    const pattern = params.areaCode ?? params.contains;
    if (pattern) query.set('pattern', pattern);
    const body = await this.json<{ objects?: PlivoAvailableNumber[] }>(await this.request(`PhoneNumber/?${query.toString()}`), 'available-numbers search');
    return (body.objects ?? []).map((n) => {
      const phoneNumber = toE164(n.number);
      const voice = n.voice_enabled ?? true;
      const price = Number.parseFloat(n.monthly_rental_rate ?? '');
      return {
        phoneNumber,
        friendlyName: null,
        locality: n.city ?? null,
        region: n.region ?? null,
        capabilities: { voiceInbound: voice && !isIndiaOutboundOnlySeries(phoneNumber), voiceOutbound: voice, sms: Boolean(n.sms_enabled) },
        monthlyPrice: Number.isFinite(price) ? price : null,
        currency: Number.isFinite(price) ? 'USD' : null,
      };
    });
  }

  async purchaseNumber(e164: string): Promise<TelephonyNumberInfo> {
    const number = toPlivoNumber(e164);
    await this.json(await this.request(`PhoneNumber/${number}/`, { method: 'POST', body: {} }), 'number purchase');
    // Read it back for its real alias and capabilities.
    return this.importNumber({ providerNumberId: number });
  }

  /** `cash_credits`, documented as US dollars. */
  async getBalance(): Promise<ProviderBalance> {
    const account = await this.json<{ cash_credits: string }>(await this.request(''), 'balance request');
    const amount = Number.parseFloat(account.cash_credits);
    if (!Number.isFinite(amount)) throw new TelephonyProviderError(`Plivo returned a non-numeric balance: "${account.cash_credits}".`);
    return { amount, currency: 'USD' };
  }
}
