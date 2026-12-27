"""Compare the model output, persisted Chat UI messages and two GTK selections."""
import json
import os
from pathlib import Path
from urllib.request import Request, urlopen

root = Path("out/upstream")
prompt = os.environ["PROMPT"]
answer = (root / "answer.txt").read_text().strip()
assert answer, "No generated model text"


def get(path):
    request = Request("http://127.0.0.1:5199/api/v2/conversations" + path,
                      headers={"Cookie": os.environ["NONA_CHAT_COOKIE"]})
    with urlopen(request, timeout=5) as reply:
        return json.load(reply)["json"]


items = get("?p=0")["conversations"]
assert len(items) == 1, "Expected exactly one conversation"
chat = get("/" + items[0]["_id"])
assert chat["model"] == "HuggingFaceTB/SmolLM2-135M-Instruct"
turns = [(m["from"], m["content"].strip()) for m in chat["messages"] if m["from"] != "system"]
assert turns == [("user", prompt), ("assistant", answer)], "Chat UI did not persist the model output"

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
    assert separator and question == "You\n" + prompt and response.strip() == answer, launch
print("PASS upstream Chat UI, MongoDB, incremental model output and GTK restart")
