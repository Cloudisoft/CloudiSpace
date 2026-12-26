"""Attaches one carrier's media-stream WebSocket to the voice pipeline.

Each carrier opens the stream with its own handshake and wraps audio in its
own messages, so the stream id is read from the handshake and the matching
serializer is used. Hanging up is never left to the serializer: it can't tell
a finished call from one being transferred (see call_control.py)."""

from __future__ import annotations

from typing import Any

from fastapi import WebSocket

from .store import CallRecord


async def open_carrier_transport(websocket: WebSocket, record: CallRecord) -> Any:
    from pipecat.runner.utils import parse_telephony_websocket
    from pipecat.serializers.plivo import PlivoFrameSerializer
    from pipecat.serializers.telnyx import TelnyxFrameSerializer
    from pipecat.serializers.twilio import TwilioFrameSerializer
    from pipecat.transports.websocket.fastapi import FastAPIWebsocketParams, FastAPIWebsocketTransport

    carrier, data = await parse_telephony_websocket(websocket)
    if carrier != record.carrier:
        raise ValueError(f"Expected a {record.carrier} media stream but received '{carrier}'.")
    if data.get("call_id"):
        record.carrier_call_sid = data["call_id"]

    stream_id = data["stream_id"]
    if carrier == "plivo":
        serializer: Any = PlivoFrameSerializer(stream_id=stream_id, params=PlivoFrameSerializer.InputParams(auto_hang_up=False))
    elif carrier == "telnyx":
        serializer = TelnyxFrameSerializer(
            stream_id=stream_id,
            # Pipecat names these from Telnyx's side: "outbound" is what
            # Telnyx sends us, as announced in its handshake.
            outbound_encoding=data.get("outbound_encoding") or "PCMU",
            inbound_encoding="PCMU",
            params=TelnyxFrameSerializer.InputParams(auto_hang_up=False),
        )
    else:
        serializer = TwilioFrameSerializer(stream_sid=stream_id, params=TwilioFrameSerializer.InputParams(auto_hang_up=False))

    return FastAPIWebsocketTransport(
        websocket=websocket,
        params=FastAPIWebsocketParams(audio_in_enabled=True, audio_out_enabled=True, add_wav_header=False, serializer=serializer),
    )
