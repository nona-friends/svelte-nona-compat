"""Compare the selected file, actual model input and output, Chat UI storage and two GTK selections."""
import hashlib
import json
import os
from pathlib import Path
from urllib.request import Request, urlopen

root = Path("out/upstream")
prompt = os.environ["PROMPT"]
note = (root / "note.txt").read_bytes()
digest = hashlib.sha256(note).hexdigest()
expected = b'<document name="note.txt" type="text/plain">\n' + note + b'\n</document>\n\n' + prompt.encode()
assert (root / "model-input.txt").read_bytes() == expected, "Wrong model input or attachment"
answer = (root / "answer.txt").read_text().strip()
assert answer, "No generated model text"


def request(path):
    headers = {"Cookie": os.environ["NONA_CHAT_COOKIE"]}
    req = Request("http://127.0.0.1:5199" + path, headers=headers)
    return urlopen(req, timeout=5)


def get(path):
    with request("/api/v2/conversations" + path) as reply:
        return json.load(reply)["json"]


items = get("?p=0")["conversations"]
assert len(items) == 1, "Expected exactly one conversation"
chat_id = items[0]["_id"]
chat = get("/" + chat_id)
assert chat["model"] == "HuggingFaceTB/SmolLM2-135M-Instruct"
messages = [m for m in chat["messages"] if m["from"] != "system"]
turns = [(m["from"], m["content"].strip()) for m in messages]
assert turns == [("user", prompt), ("assistant", answer)], "Chat UI did not persist the model output"
assert messages[0]["files"] == [
    {"type": "hash", "name": "note.txt", "mime": "text/plain", "value": digest}
], "Wrong attachment metadata in Chat UI history"
with request(f"/conversation/{chat_id}/output/{digest}") as reply:
    assert reply.headers.get("Content-Type") == "text/plain", "Wrong stored MIME type"
    assert reply.read() == note, "Downloaded attachment differs from the selected file"
downloads = root / "downloads"
assert (downloads / "note.txt").read_bytes() == note
trace = json.loads((downloads / "trace.json").read_bytes())
assert trace["format"] == "chat-ui-conversation-trace" and trace["version"] == 1
saved = trace["conversation"]
assert saved["id"] == chat_id and saved["model"] == chat["model"]
trace_turns = [m for m in saved["messages"] if m["from"] != "system"]
assert [(m["from"], m["content"].strip()) for m in trace_turns] == turns
assert trace_turns[0]["files"] == messages[0]["files"]
for downloaded in downloads.iterdir():
    assert downloaded.is_file() and (downloaded.stat().st_mode & 0o777) == 0o600
print("PASS native JSON trace and exact saved attachment from the upstream server")

partial = False
for sample in (root / "frames").glob("*.txt"):
    content = sample.read_text().partition("\nAssistant\n")[2].strip()
    if content and len(content) < len(answer) and answer.startswith(content):
        partial = True
        break
assert partial, "No partial reply copied from GTK during inference"
for launch in ["generated", "restarted"]:
    text = (root / (launch + ".txt")).read_text().strip()
    question, separator, response = text.partition("\n\nAssistant\n")
    assert separator and question == f"You\n{prompt}\nAttachment · note.txt" and response.strip() == answer, launch
print("PASS upstream Chat UI, UTF-8 attachment in model input and GridFS, incremental model output and GTK restart")
