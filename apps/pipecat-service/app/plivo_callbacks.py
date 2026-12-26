"""Plivo's callbacks for one call: ring, answer, transfer and hangup.

Every request must carry a valid X-Plivo-Signature-V3 for the auth token the
call was placed with; anything else gets a 403 and changes nothing."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response
from plivo.utils import validate_v3_signature

from .call_control import finish_call
from .config import settings
from .store import CallRecord, call_store
from .telephony import plivo_stream_xml, plivo_transfer_xml
from .webhook_client import post_event

router = APIRouter(prefix="/plivo/{pipecat_call_id}")

# Plivo CallStatus -> (our terminal status, the ended_reason Node's
# disposition and retry rules already understand).
UNANSWERED = {
    "busy": ("failed", "customer-busy"),
    "no-answer": ("failed", "customer-did-not-answer"),
    "timeout": ("failed", "customer-did-not-answer"),
    "cancel": ("failed", "customer-did-not-answer"),
}


async def _verified(request: Request, pipecat_call_id: str, action: str) -> tuple[CallRecord, dict[str, str]]:
    record = call_store.get(pipecat_call_id)
    if not record or record.carrier != "plivo" or not record.plivo_auth_token:
        raise HTTPException(status_code=404, detail="Call not found.")
    form = {key: str(value) for key, value in (await request.form()).items()}
    # The URL Plivo was given, not request.url: behind a proxy the service
    # sees a different scheme and host than the one that was signed.
    url = f"{settings.public_http_url}/plivo/{pipecat_call_id}/{action}"
    headers = request.headers
    signature, nonce = headers.get("x-plivo-signature-v3"), headers.get("x-plivo-signature-v3-nonce")
    if not signature or not nonce or not validate_v3_signature("POST", url, nonce, record.plivo_auth_token, signature, dict(form)):
        raise HTTPException(status_code=403, detail="Invalid Plivo signature.")
    if form.get("CallUUID"):
        record.carrier_call_sid = form["CallUUID"]
    return record, form


def _xml(body: str) -> Response:
    return Response(content=body, media_type="application/xml")


@router.post("/ring")
async def ring(request: Request, pipecat_call_id: str) -> dict:
    record, _ = await _verified(request, pipecat_call_id, "ring")
    if record.status == "dialing":
        record.status = "ringing"
        await post_event(pipecat_call_id=pipecat_call_id, event_type="ringing")
    return {"ok": True}


@router.post("/answer")
async def answer(request: Request, pipecat_call_id: str) -> Response:
    record, _ = await _verified(request, pipecat_call_id, "answer")
    return _xml(plivo_stream_xml(f"{settings.PUBLIC_MEDIA_STREAM_URL}/media-stream/{record.pipecat_call_id}"))


@router.post("/transfer")
async def transfer(request: Request, pipecat_call_id: str) -> Response:
    record, _ = await _verified(request, pipecat_call_id, "transfer")
    if record.status != "transferring" or not record.transfer_destination_e164:
        return _xml('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>')
    record.status = "transferred"
    await post_event(pipecat_call_id=pipecat_call_id, event_type="transferred")
    return _xml(plivo_transfer_xml(record.transfer_destination_e164, record.from_e164))


@router.post("/hangup")
async def hangup(request: Request, pipecat_call_id: str) -> dict:
    record, form = await _verified(request, pipecat_call_id, "hangup")
    call_status = form.get("CallStatus", "").lower()
    cause = form.get("HangupCauseName") or form.get("HangupCause") or None
    if call_status in UNANSWERED:
        status, reason = UNANSWERED[call_status]
    elif call_status == "completed":
        status, reason = "completed", "customer-ended-call"
    else:
        status, reason = "failed", cause or "carrier-failed"
    duration = form.get("Duration", "")
    await finish_call(
        record,
        status,
        record.ended_reason or reason,
        hang_up=False,
        extra={"carrier_hangup_cause": cause, **({"duration_seconds": int(duration)} if duration.isdigit() else {})},
    )
    record.plivo_auth_token = None
    return {"ok": True}
