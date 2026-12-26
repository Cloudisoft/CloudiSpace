import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlivoProvider } from './plivo.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
afterEach(() => vi.unstubAllGlobals());

describe('PlivoProvider', () => {
  it('lists every page as E.164 and marks the 140 series outbound only', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ meta: { next: '/next' }, objects: [{ number: '911409876543', voice_enabled: true }] }))
      .mockResolvedValueOnce(json({ meta: { next: null }, objects: [{ number: '918041234567', alias: 'Support', voice_enabled: true, sms_enabled: false }] }));
    vi.stubGlobal('fetch', fetchMock);
    const numbers = await new PlivoProvider('MA1', 'secret').listNumbers();
    expect(numbers.map((n) => [n.phoneNumber, n.capabilities.voiceInbound, n.capabilities.voiceOutbound])).toEqual([
      ['+911409876543', false, true],
      ['+918041234567', true, true],
    ]);
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('https://api.plivo.com/v1/Account/MA1/Number/?limit=20&offset=20');
    expect(init.headers.Authorization).toBe(`Basic ${Buffer.from('MA1:secret').toString('base64')}`);
  });

  it("passes on Plivo's reason when a purchase needs KYC", async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ error: "Compliance application must be in 'accepted' status." }, 400)));
    await expect(new PlivoProvider('MA1', 'secret').purchaseNumber('+918041234567')).rejects.toThrow(/Compliance application/);
  });

  it('rejects wrong credentials and reports the balance', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 401 })));
    await expect(new PlivoProvider('', '').connect({ auth_id: 'x', auth_token: 'y' })).rejects.toThrow(/401/);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ cash_credits: '12.50' })));
    expect(await new PlivoProvider('MA1', 's').getBalance()).toEqual({ amount: 12.5, currency: 'USD' });
  });
});
