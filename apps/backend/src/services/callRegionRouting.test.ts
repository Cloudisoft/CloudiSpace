import { describe, expect, it } from 'vitest';
import { indiaCallBlock, routeCallByDestination } from './callRegionRouting.js';

const number = (id: string, phone_number: string, provider_key: string) => ({ id, phone_number, provider_key, status: 'active', organization_id: 'org-1', capabilities: { voice_outbound: true } });
const US = number('us', '+12025550143', 'twilio');
const IN_PROMO = number('promo', '+911409876543', 'plivo');
const IN_SERVICE = number('service', '+918041234567', 'plivo');

function db(rows: unknown[]) {
  const builder: any = { select: () => builder, eq: () => builder, order: async () => ({ data: rows, error: null }) };
  return { from: () => builder } as any;
}
const base = { organizationId: 'org-1', engine: 'vapi' as const, transferDestination: null };

describe('routeCallByDestination', () => {
  it('sends a US or other foreign call through Vapi with the chosen number', async () => {
    for (const customerNumber of ['+14845551234', '+447911123456', '+971501234567']) {
      expect(await routeCallByDestination(db([]), { ...base, phoneNumber: US, customerNumber, purpose: 'promotional' })).toEqual({ engine: 'vapi', phoneNumber: US });
    }
  });

  it('sends an Indian call through Plivo even when a US number and Vapi were chosen', async () => {
    const route = await routeCallByDestination(db([US, IN_PROMO, IN_SERVICE]), { ...base, phoneNumber: US, customerNumber: '+919876543210', purpose: 'service' });
    expect(route).toEqual({ engine: 'pipecat', phoneNumber: IN_SERVICE });
  });

  it('uses only 140-series numbers for promotional calls, and never for service calls', async () => {
    const promo = await routeCallByDestination(db([IN_SERVICE, IN_PROMO]), { ...base, phoneNumber: IN_SERVICE, customerNumber: '+919876543210', purpose: 'promotional' });
    expect(promo.phoneNumber).toBe(IN_PROMO);
    await expect(routeCallByDestination(db([IN_PROMO]), { ...base, phoneNumber: IN_PROMO, customerNumber: '+919876543210', purpose: 'service' })).rejects.toThrow(/outside the 140 series/);
  });

  it('refuses an Indian call without an Indian Plivo number instead of dialing from abroad', async () => {
    await expect(routeCallByDestination(db([US]), { ...base, phoneNumber: US, customerNumber: '+919876543210', purpose: 'service' })).rejects.toThrow(/Indian Plivo number/);
  });

  it('refuses to transfer an Indian call abroad', async () => {
    await expect(
      routeCallByDestination(db([IN_SERVICE]), { ...base, phoneNumber: IN_SERVICE, transferDestination: '+12025550143', customerNumber: '+919876543210', purpose: 'service' }),
    ).rejects.toThrow(/Indian \(\+91\)/);
  });

  it('never dials abroad from a Plivo number', async () => {
    const swapped = await routeCallByDestination(db([IN_SERVICE, US]), { ...base, phoneNumber: IN_SERVICE, customerNumber: '+14845551234', purpose: 'service' });
    expect(swapped).toEqual({ engine: 'vapi', phoneNumber: US });
    await expect(routeCallByDestination(db([IN_SERVICE]), { ...base, phoneNumber: IN_SERVICE, customerNumber: '+14845551234', purpose: 'service' })).rejects.toThrow(/Vapi/);
  });
});

describe('indiaCallBlock', () => {
  const noon = new Date('2026-06-01T06:30:00Z'); // 12:00 IST
  const input = { customerNumber: '+919876543210', purpose: 'promotional' as const, marketingConsentAt: '2026-01-01T00:00:00Z', now: noon };

  it('allows a consented promotional call in the permitted hours', () => expect(indiaCallBlock(input)).toBeNull());
  it('blocks without recorded consent', () => expect(indiaCallBlock({ ...input, marketingConsentAt: null })?.code).toBe('india_no_consent'));
  it('blocks before 10:00 and from 21:00 India time', () => {
    expect(indiaCallBlock({ ...input, now: new Date('2026-06-01T04:29:00Z') })?.code).toBe('india_outside_hours');
    expect(indiaCallBlock({ ...input, now: new Date('2026-06-01T04:30:00Z') })).toBeNull();
    expect(indiaCallBlock({ ...input, now: new Date('2026-06-01T15:29:00Z') })).toBeNull();
    expect(indiaCallBlock({ ...input, now: new Date('2026-06-01T15:30:00Z') })?.code).toBe('india_outside_hours');
  });
  it('does not apply to service calls or other countries', () => {
    expect(indiaCallBlock({ ...input, purpose: 'service', marketingConsentAt: null })).toBeNull();
    expect(indiaCallBlock({ ...input, customerNumber: '+14845551234', marketingConsentAt: null })).toBeNull();
  });
});
