"""What the AI can do during a self-hosted call - the same actions the managed
engine offers. Everything that touches business data runs in the Node backend
(services/toolCallHandler.ts), which checks and records it; only hanging up
and transferring happen here."""

from __future__ import annotations

from typing import Any
from uuid import uuid4

from .call_control import transfer_call
from .store import CallRecord
from .telephony import CarrierControlError
from .webhook_client import post_event

UNAVAILABLE = "That didn't work right now - carry on with the call."


async def run_node_tool(record: CallRecord, name: str, arguments: dict[str, Any]) -> str:
    call_id = uuid4().hex
    answer = await post_event(
        pipecat_call_id=record.pipecat_call_id,
        event_type="tool-calls",
        extra={"tool_calls": [{"id": call_id, "name": name, "arguments": arguments}]},
    )
    for result in (answer or {}).get("results", []):
        if result.get("toolCallId") == call_id:
            return str(result.get("result"))
    return UNAVAILABLE


def build_call_tools(record: CallRecord, *, has_knowledge_base: bool) -> Any:
    from pipecat.adapters.schemas.function_schema import FunctionSchema
    from pipecat.adapters.schemas.tools_schema import ToolsSchema
    from pipecat.frames.frames import EndWorkerFrame

    async def via_node(params: Any) -> None:
        await params.result_callback(await run_node_tool(record, params.function_name, dict(params.arguments)))

    async def end_call(params: Any) -> None:
        record.ended_reason = "assistant-ended-call"
        # Queued behind the goodbye, so that finishes playing first.
        await params.llm.push_frame(EndWorkerFrame())

    async def transfer(params: Any) -> None:
        try:
            await transfer_call(record)
        except CarrierControlError as exc:
            await params.result_callback(f"The transfer failed: {exc} Apologise and offer a callback instead.")

    text = {"type": "string"}
    tools = [
        FunctionSchema(
            name="schedule_callback",
            description="Schedule a callback when the caller asks to be called back later. Agree on a specific date and time with the caller first and confirm it back to them, then call this.",
            properties={
                "scheduled_at": {**text, "description": "The agreed callback time as an ISO 8601 timestamp with the caller's UTC offset."},
                "timezone": {**text, "description": "The caller's IANA timezone if known."},
                "reason": {**text, "description": "Why they want a callback."},
            },
            required=["scheduled_at"],
            handler=via_node,
        ),
        FunctionSchema(
            name="request_dnc",
            description="Use only when the caller explicitly asks not to be called again. Adds their number to the Do Not Call list.",
            properties={"reason": {**text, "description": "What the caller said."}},
            required=[],
            handler=via_node,
        ),
        FunctionSchema(
            name="end_call",
            description="Hang up. Say goodbye first, then call this once the conversation is finished.",
            properties={},
            required=[],
            handler=end_call,
        ),
    ]
    if has_knowledge_base:
        tools.append(
            FunctionSchema(
                name="search_knowledge_base",
                description="Look up facts in this company's knowledge base. Call it whenever the caller asks something specific you aren't certain of from your instructions.",
                properties={"query": {**text, "description": "A short search query for what the caller wants to know."}},
                required=["query"],
                handler=via_node,
            )
        )
    if record.transfer_destination_e164:
        tools.append(
            FunctionSchema(
                name="transfer_call",
                description="Connect the caller to a person. Tell them you are transferring them, then call this.",
                properties={},
                required=[],
                handler=transfer,
            )
        )
    return ToolsSchema(standard_tools=tools)
