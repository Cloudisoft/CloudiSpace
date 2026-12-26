# Calling in India

The number called decides the route (`apps/backend/src/services/callRegionRouting.ts`):

| Called number | Route |
| --- | --- |
| +91 | Plivo with an Indian number, on `apps/pipecat-service` |
| Any other | Vapi, with a Twilio, Telnyx or SIP number |

If the chosen number doesn't fit the route, an active one that does is used. If there is none, the call is refused with the reason.

## What the app enforces for +91

- **Promotional calls** need recorded consent, a 140-series Plivo number, and are placed only from 10:00 to 21:00 India time.
- **Service calls** need an Indian Plivo number outside the 140 series.
- A call can only be transferred to another +91 number.
- The organization's do-not-call list applies to every call.

## What you have to arrange

- A Plivo account with completed KYC for India, an Indian number, and a 140-series number for promotional calls.
- Registration and scrubbing against the national do-not-call registry, as your telecom provider requires. The app does not check that registry.
- `apps/pipecat-service` running at a public address, with its speech and AI keys (see its `.env.example`).

Plivo's rules: https://www.plivo.com/docs/voice/concepts/india-calling. This is not legal advice; confirm the current TRAI rules before a campaign.
