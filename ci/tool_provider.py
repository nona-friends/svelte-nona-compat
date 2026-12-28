"""A deterministic provider for the MCP wiring test only. No CPU inference here."""
import json
import time
from uuid import uuid4

MODEL = "fixture/Weather"
CATALOG = {"object": "model", "id": MODEL, "owned_by": "fixture",
           "architecture": {"input_modalities": ["text"]},
           "providers": [{"provider": "fixture", "supports_tools": True, "context_length": 32768}]}
PROMPT = "Use the weather tool for Paris."
CALL_ID = "call_weather_1"


def response(body, output):
    if body.get("stream") is not True:
        raise ValueError("Expected streaming provider request")
    messages = body["messages"]
    if not any(item.get("role") == "user" and PROMPT in str(item.get("content")) for item in messages):
        raise ValueError("Missing prompt")
    answers = [item for item in messages if item.get("role") == "tool"]
    if not answers:
        tools = body.get("tools") or []
        if not any(t.get("function", {}).get("name") == "weather" for t in tools):
            raise ValueError("No advertised weather tool")
        call = {"index": 0, "id": CALL_ID, "type": "function",
                "function": {"name": "weather", "arguments": json.dumps({"city": "Paris"})}}
        return {"tool_calls": [call]}, "tool_calls"
    weather = (output / "weather.txt").read_text(encoding="utf-8")
    # The upstream MCP loop normalizes provider call IDs for replay.
    calls = [call for item in messages if item.get("role") == "assistant"
             for call in item.get("tool_calls") or [] if call.get("function", {}).get("name") == "weather"]
    if (len(answers) != 1 or len(calls) != 1 or not calls[0].get("id")
            or answers[0].get("tool_call_id") != calls[0]["id"]
            or not weather.startswith("Sunny in Paris · ") or weather not in str(answers[0].get("content"))):
        raise ValueError("Unexpected tool reply")
    # Derive a distinct answer from the actual HTTP result so the transcript
    # can prove that the second round made it back from the tool to Chat UI.
    return {"content": "Weather confirmed " + weather.split(" · ")[-1]}, "stop"


def serve(handler, body, output):
    try:
        delta, finish = response(body, output)
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        print("Tool contract failed", type(exc).__name__, flush=True)
        return handler.reply(400, {"error": {"message": "Invalid tool contract"}})
    handler.send_response(200)
    handler.send_header("Content-Type", "text/event-stream")
    handler.end_headers()
    cid = "chatcmpl-" + uuid4().hex
    for payload, reason in [({"role": "assistant"}, None), (delta, None), ({}, finish)]:
        data = {"id": cid, "object": "chat.completion.chunk", "created": int(time.time()), "model": MODEL,
                "choices": [{"index": 0, "delta": payload, "finish_reason": reason}]}
        handler.wfile.write(b"data: " + json.dumps(data).encode() + b"\n\n")
    handler.wfile.write(b"data: [DONE]\n\n")
    handler.wfile.flush()
    print("PASS tool provider round", finish, flush=True)
