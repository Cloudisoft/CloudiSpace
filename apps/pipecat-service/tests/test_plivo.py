"""Plivo (India domestic) calls: origination, signed callbacks, the audio
stream, hanging up and transferring. Carrier HTTP is faked at httpx; the
signatures are made with Plivo's own SDK and the pipeline is real pipecat."""

import asyncio
import json

import httpx
import pytest
from fastapi.testclient import TestClient
from plivo.utils.signature_v3 import construct_post_url, get_signature_v3

import app.call_control as call_control
import app.main as main_module
import app.plivo_callbacks as plivo_callbacks
import app.telephony as telephony
from app.main import app
from app.pipeline import build_pipeline
from app.store import call_store

client = TestClient(app)
PUBLIC = "https://voice.example.com"

BODY = {
    "internal_call_id": "call-1",
    "organization_id": "org-1",
    "agent_version_id": "version-1",
    "from_e164": "+912212345678",
    "to_e164": "+919876543210",
    "transfer_destination_e164": "+912287654321",
    "first_message_override": "Namaste, how are you today?",
    "system_prompt_override": "You are Asha.",
    "telephony": {"provider": "plivo", "auth_id": "MAXXXX", "auth_token": "plivo-secret"},
    "agent": {"max_call_duration_seconds": 600},
}


@pytest.fixture(autouse=True)
def engine(reset_settings, monkeypatch):
    reset_settings.OPENAI_API_KEY = "sk-test"
    reset_settings.DEEPGRAM_API_KEY = "dg-test"
    reset_settings.ELEVENLABS_API_KEY = "el-test"
    reset_settings.PUBLIC_MEDIA_STREAM_URL = "wss://voice.example.com"


@pytest.fixture
def events(monkeypatch):
    sent = []

    async def fake_post_event(*, pipecat_call_id, event_type, extra=None):
        sent.append((event_type, extra or {}))

    for module in (main_module, call_control, plivo_callbacks):
        monkeypatch.setattr(module, "post_event", fake_post_event)
    return sent


@pytest.fixture
def carrier(monkeypatch):
    """Records every request to the carrier and answers like Plivo."""
    requests = []

    def respond(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.method == "DELETE":
            return httpx.Response(204)
        return httpx.Response(201, json={"message": "call fired", "request_uuid": "uuid-1", "api_id": "a"})

    real = httpx.AsyncClient
    monkeypatch.setattr(telephony.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(respond), **kw))
    return requests


def place_call(**overrides):
    res = client.post("/calls", json={**BODY, **overrides})
    assert res.status_code == 200, res.text
    return call_store.get(res.json()["pipecat_call_id"])


def callback(record, action, form, *, token="plivo-secret", nonce="n1"):
    path = f"/plivo/{record.pipecat_call_id}/{action}"
    signature = get_signature_v3(token.encode(), construct_post_url(PUBLIC + path, dict(form)).decode(), nonce.encode()).decode()
    return client.post(path, data=form, headers={"X-Plivo-Signature-V3": signature, "X-Plivo-Signature-V3-Nonce": nonce})


def test_places_the_call_with_plivo_and_signed_callback_urls(carrier, events):
    record = place_call()
    request = carrier[0]
    assert str(request.url) == "https://api.plivo.com/v1/Account/MAXXXX/Call/"
    sent = json.loads(request.content)
    assert sent["from"] == "912212345678" and sent["to"] == "919876543210"
    assert sent["answer_url"] == f"{PUBLIC}/plivo/{record.pipecat_call_id}/answer"
    assert sent["time_limit"] == 600
    assert record.carrier == "plivo" and record.carrier_call_sid == "uuid-1"
    assert [e[0] for e in events] == ["dialing"]


def test_requires_both_plivo_credentials():
    res = client.post("/calls", json={**BODY, "telephony": {"provider": "plivo", "auth_id": "MAXXXX"}})
    assert res.status_code == 422 and "Plivo credentials" in res.json()["detail"]


def test_a_refused_call_reports_plivos_reason(monkeypatch, events):
    real = httpx.AsyncClient
    transport = httpx.MockTransport(lambda r: httpx.Response(400, json={"error": "compliance application is not in 'accepted' status"}))
    monkeypatch.setattr(telephony.httpx, "AsyncClient", lambda **kw: real(transport=transport, **kw))
    res = client.post("/calls", json=BODY)
    assert res.status_code == 502 and "compliance application" in res.json()["detail"]


def test_answer_opens_a_two_way_stream_and_rejects_forged_requests(carrier, events):
    record = place_call()
    form = {"CallUUID": "uuid-live", "CallStatus": "in-progress", "From": "912212345678"}
    res = callback(record, "answer", form)
    assert res.status_code == 200 and res.headers["content-type"].startswith("application/xml")
    assert f">wss://voice.example.com/media-stream/{record.pipecat_call_id}</Stream>" in res.text
    assert 'bidirectional="true"' in res.text and 'keepCallAlive="true"' in res.text
    assert record.carrier_call_sid == "uuid-live"

    assert callback(record, "answer", form, token="wrong").status_code == 403
    assert client.post(f"/plivo/{record.pipecat_call_id}/hangup", data={"CallStatus": "completed"}).status_code == 403
    assert not record.finished


@pytest.mark.parametrize(
    ("plivo_status", "event", "reason"),
    [("busy", "failed", "customer-busy"), ("no-answer", "failed", "customer-did-not-answer"), ("completed", "completed", "customer-ended-call")],
)
def test_hangup_reports_the_outcome_once_and_forgets_credentials(carrier, events, plivo_status, event, reason):
    record = place_call()
    assert callback(record, "hangup", {"CallUUID": "uuid-1", "CallStatus": plivo_status, "Duration": "42"}).status_code == 200
    assert events[-1][0] == event
    assert events[-1][1]["ended_reason"] == reason and events[-1][1]["duration_seconds"] == 42
    assert record.credentials is None and record.plivo_auth_token is None
    # A repeat finds no live call and reports nothing more.
    count = len(events)
    assert callback(record, "hangup", {"CallUUID": "uuid-1", "CallStatus": plivo_status}).status_code == 404
    assert len(events) == count


def test_ending_a_call_hangs_up_at_plivo(carrier, events):
    record = place_call()
    assert client.post(f"/calls/{record.pipecat_call_id}/end").status_code == 200
    assert carrier[-1].method == "DELETE" and str(carrier[-1].url).endswith("/Call/uuid-1/")
    assert events[-1][0] == "completed"


def test_transfer_connects_the_caller_and_the_stream_closing_does_not_end_the_call(carrier, events):
    record = place_call()
    res = client.post(f"/calls/{record.pipecat_call_id}/transfer", json={"destination_e164": "+912287654321"})
    assert res.status_code == 200, res.text
    sent = json.loads(carrier[-1].content)
    assert sent == {"legs": "aleg", "aleg_url": f"{PUBLIC}/plivo/{record.pipecat_call_id}/transfer", "aleg_method": "POST"}
    xml = callback(record, "transfer", {"CallUUID": "uuid-1"})
    assert "<Number>912287654321</Number>" in xml.text
    assert events[-1][0] == "transferred" and not record.finished
    callback(record, "hangup", {"CallUUID": "uuid-1", "CallStatus": "completed", "Duration": "90"})
    assert events[-1][0] == "completed"


def test_an_indian_call_cannot_be_transferred_abroad(carrier, events):
    record = place_call(transfer_destination_e164="+14155550100")
    res = client.post(f"/calls/{record.pipecat_call_id}/transfer", json={"destination_e164": "+14155550100"})
    assert res.status_code == 409 and "Indian (+91)" in res.json()["detail"]
    assert len(carrier) == 1 and record.status != "transferring"


def test_media_stream_uses_the_plivo_serializer_and_hangs_up_when_the_pipeline_ends(carrier, events, monkeypatch):
    record = place_call()
    seen = {}

    async def fake_build(*, transport, agent_config, transfer_destination_e164, pipecat_call_id):
        seen["serializer"] = type(transport._params.serializer).__name__
        seen["greeting"] = agent_config["greeting"]

        class Runner:
            async def run(self, _task):
                return None

        return Runner(), None

    monkeypatch.setattr(main_module, "build_pipeline", fake_build)
    with client.websocket_connect(f"/media-stream/{record.pipecat_call_id}") as ws:
        ws.send_text(json.dumps({"event": "start", "start": {"streamId": "s-1", "callId": "uuid-live"}}))
        ws.send_text(json.dumps({"event": "media", "media": {"payload": ""}}))
    assert seen == {"serializer": "PlivoFrameSerializer", "greeting": "Namaste, how are you today?"}
    assert carrier[-1].method == "DELETE" and "/Call/uuid-live/" in str(carrier[-1].url)
    assert [e[0] for e in events] == ["dialing", "answered", "in_progress", "completed"]


def test_the_real_pipeline_builds_with_the_installed_pipecat(carrier, events):
    """Guards against importing pipecat modules this version doesn't have."""
    from fastapi import WebSocket
    from pipecat.serializers.plivo import PlivoFrameSerializer
    from pipecat.transports.websocket.fastapi import FastAPIWebsocketParams, FastAPIWebsocketTransport

    record = place_call()

    async def build():
        socket = WebSocket({"type": "websocket"}, receive=None, send=None)
        serializer = PlivoFrameSerializer(stream_id="s", params=PlivoFrameSerializer.InputParams(auto_hang_up=False))
        transport = FastAPIWebsocketTransport(
            websocket=socket, params=FastAPIWebsocketParams(audio_in_enabled=True, audio_out_enabled=True, serializer=serializer)
        )
        return await build_pipeline(
            transport=transport,
            agent_config={"system_prompt": "You are Asha.", "greeting": "Namaste", "has_knowledge_base": True},
            transfer_destination_e164=record.transfer_destination_e164,
            pipecat_call_id=record.pipecat_call_id,
        )

    runner, task = asyncio.run(build())
    assert runner and task


def test_the_ai_gets_the_tools_this_call_allows(carrier, events):
    from app.call_tools import build_call_tools

    names = lambda record, kb: {t.name for t in build_call_tools(record, has_knowledge_base=kb).standard_tools}
    base = {"schedule_callback", "request_dnc", "end_call"}
    assert names(place_call(), True) == base | {"search_knowledge_base", "transfer_call"}
    assert names(place_call(transfer_destination_e164=None), False) == base
