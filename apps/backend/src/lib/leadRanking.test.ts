import { describe, expect, it } from 'vitest';
import type { CrmLead } from '@cloudios/shared';
import { rankToday, stageOdds } from './leadRanking.js';

const now = Date.parse('2026-06-10T12:00:00Z');
const ago = (days: number) => new Date(now - days * 86_400_000).toISOString();
const lead = (id: string, over: Partial<CrmLead>): CrmLead => ({
  id, owner_id: 'me', stage: 'contact_attempted', currency: 'USD', value: null, created_at: ago(9), last_activity_at: ago(9), first_contact_at: ago(8),
  next_follow_up_at: null, expected_close_on: null, plan_id: null, plan_step: 0, ...over,
} as CrmLead);

describe('stageOdds', () => {
  it('uses own history once ten leads are decided', () => {
    const odds = stageOdds([{ stage: 'qualified', decided: 20, won: 9 }, { stage: 'negotiation', decided: 9, won: 0 }]);
    expect(odds.find((o) => o.stage === 'qualified')).toEqual({ stage: 'qualified', odds: 0.45, based_on: 20 });
    expect(odds.find((o) => o.stage === 'negotiation')).toEqual({ stage: 'negotiation', odds: 0.8, based_on: null });
  });
});

describe('rankToday', () => {
  const rank = (leads: CrmLead[], plans = [] as never[]) => rankToday(leads, plans, stageOdds([]), now).map((i) => [i.lead.id, i.reason]);
  it('says why each lead is listed, and leaves out the rest', () => {
    expect(rank([
      lead('planned', { next_follow_up_at: ago(-2) }),
      lead('fresh', { last_activity_at: ago(1) }),
      lead('parked', { stage: 'on_hold' }),
      lead('quiet', {}),
      lead('late', { expected_close_on: '2026-06-01', last_activity_at: ago(1) }),
      lead('due', { next_follow_up_at: ago(1) }),
      lead('new', { stage: 'lead_assigned', first_contact_at: null }),
    ])).toEqual([['new', 'new'], ['due', 'follow_up'], ['late', 'close_date'], ['quiet', 'no_next_step']]);
  });
  it('puts the bigger deal first, within its currency', () => {
    expect(rank([lead('small', { value: 100 }), lead('big', { value: 900 })]).map((r) => r[0])).toEqual(['big', 'small']);
  });
  it('lists a lead whose plan ran out', () => {
    const plan = { id: 'p', name: 'P', steps: [{ day: 0, action: 'call', text: '' }] };
    expect(rank([lead('x', { plan_id: 'p', plan_step: 1, last_activity_at: ago(0) })], [plan] as never)).toEqual([['x', 'plan_done']]);
  });
});
