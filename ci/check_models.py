"""Verify the GTK directory's effect on the disposable upstream guest."""
import json
import os
import sys
import time
from urllib.request import Request, urlopen
from uuid import uuid4

from tool_provider import MODEL as WEATHER


CPU = "HuggingFaceTB/SmolLM2-135M-Instruct"
ORIGIN = "http://127.0.0.1:5199"
assert os.environ["PUBLIC_ORIGIN"] == ORIGIN and os.environ["MONGODB_DB_NAME"] == "nona_chat_ci"
cookie = os.environ["NONA_CHAT_COOKIE"]
assert cookie.startswith("hf-chat=")


def read(path, guest=cookie):
    request = Request(ORIGIN + "/api/v2/" + path, headers={"Cookie": guest})
    with urlopen(request, timeout=4) as response:
        assert response.url == request.full_url
        return json.load(response)["json"]


stage = sys.argv[1]
if stage == "catalog":
    models = read("models")
    assert [item["id"] for item in models] == [CPU, WEATHER], "Unexpected model order"
    assert models[0]["supportsTools"] is False and models[1]["supportsTools"] is True
    assert read("user/settings")["activeModel"] == CPU, "Unexpected guest default"
else:
    expected = {"weather": WEATHER, "cpu": CPU}[stage]
    deadline = time.monotonic() + 10
    while read("user/settings")["activeModel"] != expected:
        if time.monotonic() >= deadline:
            raise TimeoutError("Missing model selection in Chat UI settings")
        time.sleep(.2)
    if stage == "weather":
        # This change must not affect another guest on the same deployment.
        other = "hf-chat=" + str(uuid4())
        assert read("user/settings", other)["activeModel"] == CPU
assert read("conversations?p=0")["conversations"] == [], "Choosing a model created a chat"
print("PASS Chat UI guest model", stage)
