import type { CrmLead, FollowUpPlan, LeadStage, StageOdds, TodayItem, TodayReason } from '@cloudios/shared';

export const OPEN_STAGES = ['new_lead', 'lead_assigned', 'contact_attempted', 'qualified', 'meeting_scheduled', 'meeting_completed', 'proposal_submitted', 'negotiation'] as const satisfies readonly LeadStage[];

/** Used until enough of the company's own leads are decided. */
const STARTING_ODDS: Record<(typeof OPEN_STAGES)[number], number> = {
  new_lead: 0.05, lead_assigned: 0.05, contact_attempted: 0.1, qualified: 0.25, meeting_scheduled: 0.35, meeting_completed: 0.45, proposal_submitted: 0.6, negotiation: 0.8,
};
const ENOUGH = 10;

export function stageOdds(history: { stage: string; decided: number; won: number }[]): StageOdds[] {
  return OPEN_STAGES.map((stage) => {
    const own = history.find((h) => h.stage === stage);
    return own && own.decided >= ENOUGH ? { stage, odds: own.won / own.decided, based_on: own.decided } : { stage, odds: STARTING_ODDS[stage], based_on: null };
  });
}

const DAY = 86_400_000;
/** How pressing each reason is, 0 to 1. */
const URGENCY: Record<TodayReason, number> = { unassigned: 1, new: 1, follow_up: 0.9, close_date: 0.7, plan_done: 0.65, no_next_step: 0.5 };

function whyNow(lead: CrmLead, plan: FollowUpPlan | undefined, now: number): { reason: TodayReason; since: string } | null {
  const later = lead.next_follow_up_at && Date.parse(lead.next_follow_up_at) > now;
  if (!lead.owner_id) return { reason: 'unassigned', since: lead.created_at };
  // Someone already planned when to make contact.
  if (later) return null;
  if (!lead.first_contact_at && ['new_lead', 'lead_assigned'].includes(lead.stage)) return { reason: 'new', since: lead.created_at };
  if (lead.next_follow_up_at) return { reason: 'follow_up', since: lead.next_follow_up_at };
  if (plan && lead.plan_step >= plan.steps.length) return { reason: 'plan_done', since: lead.last_activity_at };
  // Parked on purpose, without a date.
  if (!(OPEN_STAGES as readonly string[]).includes(lead.stage)) return null;
  if (lead.expected_close_on && lead.expected_close_on < new Date(now).toISOString().slice(0, 10)) return { reason: 'close_date', since: lead.expected_close_on };
  if (now - Date.parse(lead.last_activity_at) >= 2 * DAY) return { reason: 'no_next_step', since: lead.last_activity_at };
  return null;
}

/** The leads that need someone now, the most worthwhile first: half how
 * pressing it is, the rest the chance of winning and the size of the deal
 * compared with other deals in the same currency. */
export function rankToday(leads: CrmLead[], plans: FollowUpPlan[], odds: StageOdds[], now = Date.now()): TodayItem[] {
  const values = new Map<string, number[]>();
  for (const l of leads) if (l.value) values.set(l.currency, [...(values.get(l.currency) ?? []), l.value]);
  const items: TodayItem[] = [];
  for (const lead of leads) {
    const plan = plans.find((p) => p.id === lead.plan_id);
    const why = whyNow(lead, plan, now);
    if (!why) continue;
    const chance = odds.find((o) => o.stage === lead.stage)?.odds ?? STARTING_ODDS.contact_attempted;
    const others = values.get(lead.currency) ?? [];
    const size = lead.value ? others.filter((v) => v <= lead.value!).length / others.length : 0;
    items.push({ lead, ...why, odds: chance, step: plan?.steps[lead.plan_step] ?? null, score: Math.round(100 * (0.5 * URGENCY[why.reason] + 0.25 * chance + 0.25 * size)) });
  }
  return items.sort((a, b) => b.score - a.score || Date.parse(a.since) - Date.parse(b.since));
}
