"""Ending and transferring a live call - one path for the REST API, the AI's
own tools and the media stream, so the carrier leg, the call record and the
events sent to Node always agree."""

from __future__ import annotations

import logging
from typing import Optional

from .config import settings
from .store import CallRecord
from .telephony import CarrierControlError, hang_up_call, transfer_live_call
from .webhook_client import post_event

logger = logging.getLogger("pipecat_service")


async def finish_call(record: CallRecord, status: str, reason: Optional[str], *, hang_up: bool, extra: Optional[dict] = None) -> None:
    """Ends the call once: hangs up at the carrier when asked, then reports
    the outcome. Later calls do nothing."""
    credentials, sid = record.credentials, record.carrier_call_sid
    if not record.finish(status, reason):
        return
    if hang_up and credentials and sid:
        try:
            await hang_up_call(credentials, sid)
        except CarrierControlError as exc:
            logger.error("could not hang up call %s: %s", record.pipecat_call_id, exc)
    duration = int(record.ended_at - record.answered_at) if record.answered_at and record.ended_at else None
    await post_event(
        pipecat_call_id=record.pipecat_call_id,
        event_type=status,
        extra={"ended_reason": record.ended_reason, "duration_seconds": duration, **(extra or {})},
    )


def is_india_domestic_leg(record: CallRecord) -> bool:
    return record.carrier == "plivo" and record.to_e164.startswith("+91")


async def transfer_call(record: CallRecord) -> None:
    """Connects the caller to this call's server-resolved destination.
    Raises CarrierControlError when it can't."""
    destination = record.transfer_destination_e164
    if not destination:
        raise CarrierControlError("This call has no transfer destination.")
    # Both legs of an Indian domestic call must stay in India.
    if is_india_domestic_leg(record) and not destination.startswith("+91"):
        raise CarrierControlError("A call within India can only be transferred to an Indian (+91) number.")
    if record.finished or not record.credentials or not record.carrier_call_sid:
        raise CarrierControlError("This call is no longer live.")

    previous = record.status
    record.status = "transferring"
    await post_event(pipecat_call_id=record.pipecat_call_id, event_type="transferring", extra={"destination_e164": destination})
    try:
        await transfer_live_call(
            record.credentials,
            record.carrier_call_sid,
            destination_e164=destination,
            caller_id_e164=record.from_e164,
            plivo_transfer_url=f"{settings.public_http_url}/plivo/{record.pipecat_call_id}/transfer",
        )
    except CarrierControlError:
        record.status = previous
        await post_event(pipecat_call_id=record.pipecat_call_id, event_type="transfer_failed")
        raise
