"""
Phase 6: outbound carrier call origination for apps/pipecat-service.

Places the REAL outbound call via Twilio's or Telnyx's own REST API,
using credentials that arrive TRANSIENTLY in the POST /calls request body
(see app/schemas.py's TelephonyCredentials) - never read from this
service's own environment, never persisted, never logged. This is the
concrete shape the Phase 6 task brief's "short-lived, scoped credential
fetch" option takes in this codebase: the Node backend resolves and
decrypts the org's already-stored Twilio/Telnyx credentials (Phase 5's
existing tables/adapters - nothing duplicated) and hands them to this one
request; this function uses them exactly once, synchronously, and they go
out of scope the moment the HTTP handler returns.

Both carriers are told to stream the call's audio to this service's own
publicly reachable WebSocket media-stream endpoint
(settings.PUBLIC_MEDIA_STREAM_URL + f"/media-stream/{pipecat_call_id}"),
which is where app/pipeline.py's real pipecat-ai pipeline actually
attaches once the carrier connects.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, Optional
from xml.sax.saxutils import escape, quoteattr

import httpx

from .schemas import TelephonyCredentials

TWILIO_API_BASE = "https://api.twilio.com/2010-04-01"
TELNYX_API_BASE = "https://api.telnyx.com/v2"
PLIVO_API_BASE = "https://api.plivo.com/v1"


class TelephonyOriginationError(Exception):
    """Raised when the real carrier REST call fails - never silently
    treated as success, never a simulated call SID returned."""


@dataclass
class OriginatedCall:
    carrier: Literal["twilio", "telnyx", "plivo"]
    carrier_call_sid: str


async def originate_twilio_call(
    *, account_sid: str, auth_token: str, from_e164: str, to_e164: str, stream_ws_url: str
) -> OriginatedCall:
    """Places a real outbound call via Twilio's Calls API
    (POST /2010-04-01/Accounts/{Sid}/Calls.json), using inline TwiML that
    opens a bidirectional Media Stream to our own WebSocket endpoint - the
    real, documented mechanism Twilio offers for exactly this (a
    <Connect><Stream> verb). See
    https://www.twilio.com/docs/voice/twiml/stream for the real API this
    mirrors.
    """
    twiml = f'<Response><Connect><Stream url="{stream_ws_url}" /></Connect></Response>'
    async with httpx.AsyncClient(timeout=15.0) as client:
        try:
            res = await client.post(
                f"{TWILIO_API_BASE}/Accounts/{account_sid}/Calls.json",
                auth=(account_sid, auth_token),
                data={"From": from_e164, "To": to_e164, "Twiml": twiml},
            )
        except httpx.HTTPError as exc:
            raise TelephonyOriginationError(f"Failed to reach the Twilio API: {exc}") from exc
    if res.status_code >= 300:
        raise TelephonyOriginationError(f"Twilio call origination failed ({res.status_code}): {res.text[:500]}")
    body = res.json()
    return OriginatedCall(carrier="twilio", carrier_call_sid=body["sid"])


async def originate_telnyx_call(
    *, api_key: str, from_e164: str, to_e164: str, stream_ws_url: str
) -> OriginatedCall:
    """Places a real outbound call via Telnyx's Call Control API
    (POST /v2/calls), with `stream_url` set inline so Telnyx opens its own
    bidirectional Media Streaming WebSocket to our endpoint immediately on
    answer - Telnyx's real, documented mechanism
    (https://developers.telnyx.com/docs/voice/programmable-voice/media-streaming).
    `connection_id` is expected to already exist as a Telnyx "Call Control
    Application" tied to this api_key's account; a fresh deployment must
    create one in the Telnyx portal first (see README.md).
    """
    async with httpx.AsyncClient(timeout=15.0) as client:
        try:
            res = await client.post(
                f"{TELNYX_API_BASE}/calls",
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                json={
                    "to": to_e164,
                    "from": from_e164,
                    "stream_url": stream_ws_url,
                    "stream_track": "both_tracks",
                },
            )
        except httpx.HTTPError as exc:
            raise TelephonyOriginationError(f"Failed to reach the Telnyx API: {exc}") from exc
    if res.status_code >= 300:
        raise TelephonyOriginationError(f"Telnyx call origination failed ({res.status_code}): {res.text[:500]}")
    body = res.json()
    call_control_id = body.get("data", {}).get("call_control_id")
    if not call_control_id:
        raise TelephonyOriginationError("Telnyx response did not include a call_control_id.")
    return OriginatedCall(carrier="telnyx", carrier_call_sid=call_control_id)


async def originate_plivo_call(
    *,
    auth_id: str,
    auth_token: str,
    from_e164: str,
    to_e164: str,
    callback_base_url: str,
    time_limit_seconds: Optional[int] = None,
) -> OriginatedCall:
    """Places a real outbound call via Plivo's Call API
    (POST /v1/Account/{auth_id}/Call/) - the India domestic carrier.

    Plivo has no inline-XML option: it fetches `answer_url` when the call is
    answered, and that XML (plivo_stream_xml) opens the bidirectional audio
    stream. See https://www.plivo.com/docs/voice/api/calls.
    """
    payload: dict = {
        "from": from_e164.lstrip("+"),
        "to": to_e164.lstrip("+"),
        "answer_url": f"{callback_base_url}/answer",
        "answer_method": "POST",
        "ring_url": f"{callback_base_url}/ring",
        "ring_method": "POST",
        "hangup_url": f"{callback_base_url}/hangup",
        "hangup_method": "POST",
    }
    if time_limit_seconds:
        payload["time_limit"] = time_limit_seconds
    async with httpx.AsyncClient(timeout=15.0) as client:
        try:
            res = await client.post(f"{PLIVO_API_BASE}/Account/{auth_id}/Call/", auth=(auth_id, auth_token), json=payload)
        except httpx.HTTPError as exc:
            raise TelephonyOriginationError(f"Failed to reach the Plivo API: {exc}") from exc
    if res.status_code >= 300:
        raise TelephonyOriginationError(f"Plivo call origination failed ({res.status_code}): {res.text[:500]}")
    request_uuid = res.json().get("request_uuid")
    if isinstance(request_uuid, list):
        request_uuid = request_uuid[0] if request_uuid else None
    if not request_uuid:
        raise TelephonyOriginationError("Plivo response did not include a request_uuid.")
    return OriginatedCall(carrier="plivo", carrier_call_sid=request_uuid)


def plivo_stream_xml(stream_ws_url: str) -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8"?><Response>'
        '<Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000">'
        f"{escape(stream_ws_url)}</Stream></Response>"
    )


def plivo_transfer_xml(destination_e164: str, caller_id_e164: str) -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8"?><Response>'
        f"<Dial callerId={quoteattr(caller_id_e164.lstrip('+'))}><Number>{escape(destination_e164.lstrip('+'))}</Number></Dial></Response>"
    )


class CarrierControlError(Exception):
    """A live-call action (hang up, transfer) was refused by the carrier."""


async def _carrier_request(method: str, url: str, *, ok_statuses: tuple[int, ...] = (), **kwargs) -> None:
    async with httpx.AsyncClient(timeout=15.0) as client:
        try:
            res = await client.request(method, url, **kwargs)
        except httpx.HTTPError as exc:
            raise CarrierControlError(f"Failed to reach the carrier: {exc}") from exc
    if res.status_code >= 300 and res.status_code not in ok_statuses:
        raise CarrierControlError(f"The carrier refused the request ({res.status_code}): {res.text[:300]}")


async def hang_up_call(credentials: TelephonyCredentials, carrier_call_sid: str) -> None:
    """Ends the call at the carrier. A call that is already over (404/422)
    counts as done."""
    if credentials.provider == "plivo":
        await _carrier_request(
            "DELETE",
            f"{PLIVO_API_BASE}/Account/{credentials.auth_id}/Call/{carrier_call_sid}/",
            auth=(credentials.auth_id or "", credentials.auth_token or ""),
            ok_statuses=(404,),
        )
    elif credentials.provider == "twilio":
        await _carrier_request(
            "POST",
            f"{TWILIO_API_BASE}/Accounts/{credentials.account_sid}/Calls/{carrier_call_sid}.json",
            auth=(credentials.account_sid or "", credentials.auth_token or ""),
            data={"Status": "completed"},
            ok_statuses=(404,),
        )
    else:
        await _carrier_request(
            "POST",
            f"{TELNYX_API_BASE}/calls/{carrier_call_sid}/actions/hangup",
            headers={"Authorization": f"Bearer {credentials.api_key}"},
            json={},
            ok_statuses=(404, 422),
        )


async def transfer_live_call(
    credentials: TelephonyCredentials,
    carrier_call_sid: str,
    *,
    destination_e164: str,
    caller_id_e164: str,
    plivo_transfer_url: str,
) -> None:
    """Connects the live caller to `destination_e164` at the carrier."""
    if credentials.provider == "plivo":
        await _carrier_request(
            "POST",
            f"{PLIVO_API_BASE}/Account/{credentials.auth_id}/Call/{carrier_call_sid}/",
            auth=(credentials.auth_id or "", credentials.auth_token or ""),
            json={"legs": "aleg", "aleg_url": plivo_transfer_url, "aleg_method": "POST"},
        )
    elif credentials.provider == "twilio":
        twiml = f"<Response><Dial callerId={quoteattr(caller_id_e164)}>{escape(destination_e164)}</Dial></Response>"
        await _carrier_request(
            "POST",
            f"{TWILIO_API_BASE}/Accounts/{credentials.account_sid}/Calls/{carrier_call_sid}.json",
            auth=(credentials.account_sid or "", credentials.auth_token or ""),
            data={"Twiml": twiml},
        )
    else:
        await _carrier_request(
            "POST",
            f"{TELNYX_API_BASE}/calls/{carrier_call_sid}/actions/transfer",
            headers={"Authorization": f"Bearer {credentials.api_key}"},
            json={"to": destination_e164, "from": caller_id_e164},
        )
