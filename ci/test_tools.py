"""Check the two hosted fixtures without loading MongoDB, Torch or Chat UI."""
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import mcp_fixture
from tool_provider import PROMPT, response

with TemporaryDirectory() as tmp:
    out = Path(tmp)
    service = mcp_fixture.start()
    service.receipts = out

    def post(method, *, auth=True, notification=False, **params):
        request = dict(jsonrpc="2.0", method=method, params=params)
        if not notification:
            request["id"] = 1
        headers = {"Content-Type": "application/json", "MCP-Protocol-Version": mcp_fixture.VERSION}
        if auth:
            headers["X-Fixture-Auth"] = "local-only"
        connection = HTTPConnection(*service.server_address, timeout=3)
        try:
            connection.request("POST", "/mcp", json.dumps(request).encode(), headers)
            reply = connection.getresponse()
            if not auth:
                assert reply.status == 403
                return
            if notification:
                assert reply.status == 202
                return
            assert reply.status == 200
            return json.load(reply)
        finally:
            connection.close()

    try:
        post("initialize", auth=False)
        assert post("server/discover")["error"]["code"] == -32601
        assert post("initialize", protocolVersion="2025-11-25")["result"]["protocolVersion"] == mcp_fixture.VERSION
        post("notifications/initialized", notification=True)
        tool, = post("tools/list")["result"]["tools"]
        body = {"messages": [{"role": "user", "content": PROMPT}], "stream": True,
                "tools": [{"type": "function", "function": tool}]}
        delta, reason = response(body, out)
        assert reason == "tool_calls"
        call, = delta["tool_calls"]
        args = dict(name=call["function"]["name"], arguments=json.loads(call["function"]["arguments"]))
        result = post("tools/call", **args)["result"]["content"][0]["text"]
        assert result == (out / "weather.txt").read_text()
        call["id"] = "normalized"
        body["messages"].extend([
            {"role": "assistant", "tool_calls": [call]},
            {"role": "tool", "tool_call_id": call["id"], "content": result},
        ])
        reply, reason = response(body, out)
        assert reason == "stop" and result.split(" · ")[-1] in reply["content"]
        body["messages"][-1]["tool_call_id"] = "wrong"
        try:
            response(body, out)
        except ValueError:
            pass
        else:
            raise AssertionError("Unrelated tool output accepted")
        assert not (out / "weather.duplicate").exists()
        print("PASS hosted fixture handshake, server header, two provider rounds and call binding")
    finally:
        service.close()
