"""Poll the pinned server, independently of the GTK process."""
import json
import os
import sys
import time
from pathlib import Path
from urllib.request import Request, urlopen
from tool_provider import MODEL, PROMPT


def get(path):
    request = Request("http://127.0.0.1:5199/api/v2/conversations" + path,
                      headers={"Cookie": os.environ["NONA_CHAT_COOKIE"]})
    with urlopen(request, timeout=5) as reply:
        return json.load(reply)["json"]


def ready(stage):
    listing = get("?p=0")["conversations"]
    assert len(listing) <= 2, "Unexpected extra conversations"
    if len(listing) < 2:
        return False
    chats = [get("/" + item["_id"]) for item in listing]
    (chat,) = [c for c in chats if c["model"] == MODEL]
    turns = [m for m in chat["messages"] if m["from"] != "system"]
    if stage == "created":
        return not turns
    source = Path("out/upstream/weather.txt")
    if not source.is_file() or len(turns) < 2:
        return False
    weather = source.read_text(encoding="utf-8")
    answer = "Weather confirmed " + weather.split(" · ")[-1]
    assert turns[0]["content"] == PROMPT and turns[0]["from"] == "user"
    reply = turns[-1]
    if reply["from"] != "assistant" or answer not in reply["content"]:
        return False
    updates = [e for e in reply.get("updates", []) if e.get("type") == "tool"]
    result = next((e for e in updates if e.get("subtype") == "result"), None)
    if not result:
        return False
    assert any(e["subtype"] == "call" and e["uuid"] == result["uuid"] and
               e["call"]["name"] == "weather" for e in updates)
    assert result["result"]["status"] == "success"
    assert any(weather in output.get("text", "") for output in result["result"]["outputs"])
    assert "local-only" not in json.dumps(chat)
    return True


deadline = time.monotonic() + 45
while not ready(sys.argv[1]):
    if time.monotonic() >= deadline:
        raise TimeoutError("Missing Chat UI tool conversation evidence")
    time.sleep(.4)
print("PASS Chat UI tool conversation", sys.argv[1])
