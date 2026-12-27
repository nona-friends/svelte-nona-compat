"""Check the actual Chat UI database via a separate API reader on the hosted runner."""
import json
import os
import sys
import time
from urllib.request import Request, urlopen
from tool_provider import MODEL


def get(path):
    req = Request("http://127.0.0.1:5199/api/v2/" + path,
                  headers={"Cookie": os.environ["NONA_CHAT_COOKIE"]})
    with urlopen(req, timeout=5) as response:
        return json.load(response)["json"]


def ready(stage):
    profile = get("user/settings")
    if profile["activeModel"] != MODEL or profile["streamingMode"] != "raw":
        return False
    expected = "Answer in haiku"
    if profile["customPrompts"].get(MODEL) != expected or profile["customPromptsEnabled"].get(MODEL) is not True:
        return False
    if stage == "saved":
        return True
    chats = get("conversations?p=0")["conversations"]
    if len(chats) < 3:
        return False
    assert len(chats) == 3
    created = get("conversations/" + chats[0]["_id"])
    assert created["model"] == MODEL and created["preprompt"] == expected
    system, = created["messages"]
    assert system["from"] == "system" and system["content"] == expected
    return True


deadline = time.monotonic() + 12
while not ready(sys.argv[1]):
    if time.monotonic() >= deadline:
        raise TimeoutError("Missing Chat UI profile or saved prompt")
    time.sleep(.25)
print("PASS Chat UI settings", sys.argv[1])
