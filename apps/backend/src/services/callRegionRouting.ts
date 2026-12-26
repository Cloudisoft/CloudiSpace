/**
 * Which engine and number a call uses, decided by the country it goes to:
 *   India (+91)      -> Plivo, on the self-hosted engine (both legs must
 *                       stay in India, so the caller ID must be a +91 number)
 *   everywhere else  -> Vapi, unless the caller explicitly asked for the
 *                       other engine
 *
 * It also applies India's commercial-calling rules before anything is
 * dialed. They follow https://www.plivo.com/docs/voice/concepts/india-calling
 * and TRAI's TCCCPR; see docs/INDIA_CALLING.md for sources and limits.
 */
import type { CallEngine, CallPurpose } from '@cloudios/shared';
import { ValidationError } from '../lib/errors.js';
import type { getSupabaseAdmin } from '../lib/supabase.js';
import { getLocalTimeParts } from './leadEligibility.js';

type Supabase = ReturnType<typeof getSupabaseAdmin>;

const INDIA_TIMEZONE = 'Asia/Kolkata';
/** Promotional calls are blocked by default outside 10:00-21:00 IST. */
const PROMOTIONAL_START = 10 * 60;
const PROMOTIONAL_END = 21 * 60;

export function isIndianNumber(e164: string): boolean {
  return e164.startsWith('+91');
}

/** 140 = promotional calls only. Every other series = service calls only. */
export function isPromotionalSeries(e164: string): boolean {
  return e164.startsWith('+91140');
}

/** Why a call to this number may not be placed now, or null when it may.
 * `temporary` blocks (the clock) clear by themselves. */
export function indiaCallBlock(input: {
  customerNumber: string;
  purpose: CallPurpose;
  marketingConsentAt: string | null | undefined;
  now: Date;
}): { code: 'india_no_consent' | 'india_outside_hours'; message: string; temporary: boolean } | null {
  if (!isIndianNumber(input.customerNumber) || input.purpose !== 'promotional') return null;
  if (!input.marketingConsentAt) {
    return { code: 'india_no_consent', message: 'Promotional calls in India need this person\'s recorded consent. Record it on the lead first.', temporary: false };
  }
  const { minutesOfDay } = getLocalTimeParts(INDIA_TIMEZONE, input.now);
  if (minutesOfDay < PROMOTIONAL_START || minutesOfDay >= PROMOTIONAL_END) {
    return { code: 'india_outside_hours', message: 'Promotional calls in India are only placed between 10:00 and 21:00 India time.', temporary: true };
  }
  return null;
}

export interface CallRoute {
  engine: CallEngine;
  phoneNumber: Record<string, any>;
}

async function findNumber(supabase: Supabase, orgId: string, accepts: (n: Record<string, any>) => boolean): Promise<Record<string, any> | null> {
  const { data, error } = await supabase.from('phone_numbers').select('*').eq('organization_id', orgId).eq('status', 'active').order('created_at', { ascending: true });
  if (error) throw error;
  return ((data ?? []) as Record<string, any>[]).find((n) => n.capabilities?.voice_outbound !== false && accepts(n)) ?? null;
}

export async function routeCallByDestination(
  supabase: Supabase,
  input: {
    organizationId: string;
    engine: CallEngine;
    phoneNumber: Record<string, any>;
    customerNumber: string;
    transferDestination: string | null;
    purpose: CallPurpose;
  },
): Promise<CallRoute> {
  const { organizationId, phoneNumber, customerNumber, purpose } = input;

  if (!isIndianNumber(customerNumber)) {
    // Vapi can't dial from a Plivo number, so another one is used.
    if (input.engine === 'vapi' && phoneNumber.provider_key === 'plivo') {
      const other = await findNumber(supabase, organizationId, (n) => n.provider_key !== 'plivo');
      if (!other) throw new ValidationError('Calls outside India go through Vapi, which needs a Twilio, Telnyx or SIP number. Add one under Phone Numbers.');
      return { engine: 'vapi', phoneNumber: other };
    }
    return { engine: input.engine, phoneNumber };
  }

  const promotional = purpose === 'promotional';
  const usable = (n: Record<string, any>): boolean =>
    n.provider_key === 'plivo' && isIndianNumber(n.phone_number) && isPromotionalSeries(n.phone_number) === promotional;
  const number = usable(phoneNumber) ? phoneNumber : await findNumber(supabase, organizationId, usable);
  if (!number) {
    throw new ValidationError(
      promotional
        ? 'Promotional calls in India must come from a 140-series Plivo number. Add one under Phone Numbers, or mark this as a service call if it is one.'
        : 'Service calls in India must come from an Indian Plivo number outside the 140 series. Add one under Phone Numbers.',
    );
  }
  if (input.transferDestination && !isIndianNumber(input.transferDestination)) {
    throw new ValidationError('A call within India can only be transferred to an Indian (+91) number. Change the transfer number first.');
  }
  return { engine: 'pipecat', phoneNumber: number };
}
