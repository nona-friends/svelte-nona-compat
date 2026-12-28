"""Match each paused CPU prefix to the native transcript and the live Chat UI turn."""
import json
import os
import sys
import time
from pathlib import Path
from urllib.request import Request, urlopen

root = Path("out/upstream")
prompt = os.environ["PROMPT"]


def request(path):
    headers = {"Cookie": os.environ["NONA_CHAT_COOKIE"]}
    req = Request("http://127.0.0.1:5199" + path, headers=headers)
    return urlopen(req, timeout=5)


def get(path):
    with request("/api/v2/conversations" + path) as reply:
        return json.load(reply)["json"]


def matches(text, stage):
    # Before the original POST finishes, the composer renders the pending
    # user text. Every reattached transcript must also carry the saved file.
    question = f"You\n{prompt}"
    if stage != "initial":
        question += "\nAttachment · note.txt"
    number = 2 if stage == "advanced" else 1
    prefix = (root / f"cpu-prefix-{number}.txt").read_text().strip()
    head, sep, reply = text.strip().partition("\n\nAssistant\n")
    return bool(prefix and sep and head == question and reply.strip() == prefix)


def checkpoint(number):
    # generation/writer.ts batches MongoDB writes and materializes content
    # with its matching cursor every 3 s. Never assume one event per token.
    expected = (root / f"cpu-prefix-{number}.txt").read_text().strip()
    [row] = get("?p=0")["conversations"]
    deadline = time.monotonic() + 15
    while True:
        chat = get("/" + row["_id"])
        user, assistant = [m for m in chat["messages"] if m["from"] != "system"]
        assert user["from"] == "user" and user["content"] == prompt and assistant["from"] == "assistant"
        state = chat["turnState"]
        assert state["status"] == "running" and state["messageId"] == assistant["id"]
        assert not assistant.get("interrupted") and not (root / "answer.txt").exists()
        cursor = assistant.get("materializedSeq", 0)
        if cursor > 0 and assistant["content"].strip() == expected:
            snapshot = dict(chat=chat["id"], message=assistant["id"], run=assistant["generationId"], seq=cursor)
            (root / f"cpu-turn-{number}.txt").write_text(json.dumps(snapshot))
            print(f"PASS running Chat UI turn at CPU checkpoint {number}, materialized sequence {cursor}")
            return
        if time.monotonic() >= deadline:
            raise TimeoutError("Server did not store the visible partial reply")
        time.sleep(.2)


if __name__ == "__main__":
    if sys.argv[1] == "sample":
        raise SystemExit(not matches(sys.stdin.read(), sys.argv[2]))
    checkpoint(int(sys.argv[1]))
