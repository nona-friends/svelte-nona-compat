"""Loopback-only CPU inference for the hosted Chat UI desktop check."""

import hashlib
import json
import os
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import NamedTemporaryFile
from uuid import uuid4
import tool_provider

os.environ["HF_HUB_DISABLE_IMPLICIT_TOKEN"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ["TOKENIZERS_PARALLELISM"] = "false"

import torch
import transformers
from huggingface_hub import snapshot_download
from transformers import AutoModelForCausalLM, AutoTokenizer, TextStreamer

MODEL = "HuggingFaceTB/SmolLM2-135M-Instruct"
REVISION = "12fd25f77366fa6b3b4b768ec3050bf629380bac"
# https://huggingface.co/HuggingFaceTB/SmolLM2-135M-Instruct/blob/12fd25f77366fa6b3b4b768ec3050bf629380bac/model.safetensors
WEIGHTS_SHA256 = "5af571cbf074e6d21a03528d2330792e532ca608f24ac70a143f6b369968ab8c"
PROMPT = "Name three colors and explain them in one sentence."
MAX_TOKENS = 48


def load_model():
    if torch.__version__ != "2.7.1+cpu" or transformers.__version__ != "4.53.3":
        raise RuntimeError("Expected torch 2.7.1+cpu and transformers 4.53.3")
    torch.set_num_threads(2)
    torch.manual_seed(0)
    torch.use_deterministic_algorithms(True)
    snapshot = Path(snapshot_download(
        MODEL, revision=REVISION, token=False, max_workers=1,
        allow_patterns=[
            "model.safetensors", "config.json", "generation_config.json",
            "special_tokens_map.json", "tokenizer.json", "tokenizer_config.json",
            "vocab.json", "merges.txt",
        ],
    ))
    with (snapshot / "model.safetensors").open("rb") as weights:
        if hashlib.file_digest(weights, "sha256").hexdigest() != WEIGHTS_SHA256:
            raise RuntimeError("Unexpected SmolLM2 weights")
    options = dict(local_files_only=True, trust_remote_code=False)
    tokenizer = AutoTokenizer.from_pretrained(snapshot, **options)
    model = AutoModelForCausalLM.from_pretrained(
        snapshot, use_safetensors=True, torch_dtype=torch.float32, **options
    ).cpu().eval()
    return model, tokenizer


def read_messages(body):
    if body["model"].split(":", 1)[0] != MODEL:
        raise ValueError("Unexpected model")
    messages = []
    for item in body["messages"]:
        role, text = item["role"], item["content"]
        if isinstance(text, list):
            if any(part["type"] != "text" for part in text):
                raise ValueError("Only text input is supported")
            text = "".join(part["text"] for part in text)
        if role not in ("system", "user", "assistant") or not isinstance(text, str):
            raise ValueError("Invalid chat message")
        if role != "system" or text.strip():
            messages.append({"role": role, "content": text})
    if not messages:
        raise ValueError("Missing messages")
    return messages


def publish(name, text):
    with NamedTemporaryFile(dir=output, delete=False) as temp:
        temp.write(text.encode("utf-8"))
    os.replace(temp.name, output / name)


@torch.inference_mode()
def complete(messages, emit, max_tokens, gated):
    inputs = tokenizer.apply_chat_template(
        messages, add_generation_prompt=True, tokenize=True,
        return_tensors="pt", return_dict=True,
    )
    prompt_length = inputs.input_ids.shape[1]
    if prompt_length + max_tokens > model.config.max_position_embeddings:
        raise ValueError("Context too long")
    decode = dict(skip_special_tokens=True, clean_up_tokenization_spaces=False)
    pieces = []

    # Pause inside generate(), not after an eager worker has already
    # computed the full answer. Each GTK checkpoint releases exactly one gate.
    class Streamer(TextStreamer):
        generated = 0
        gates = 0

        def put(self, value):
            if not self.next_tokens_are_prompt:
                self.generated += value.numel()
            super().put(value)

        def on_finalized_text(self, piece, stream_end=False):
            if not piece:
                return
            pieces.append(piece)
            if emit:
                emit(piece)
                time.sleep(0.12)
            if not gated or stream_end or self.gates == 2 or self.generated < 2 or not piece.strip():
                return
            self.gates += 1
            publish(f"cpu-prefix-{self.gates}.txt", "".join(pieces))
            print(f"Paused CPU at token {self.generated}, checkpoint {self.gates}", flush=True)
            deadline = time.monotonic() + 60
            while not (output / f"continue-{self.gates}").exists():
                if time.monotonic() >= deadline:
                    raise TimeoutError("Missing GTK checkpoint")
                time.sleep(.05)

    streamer = Streamer(tokenizer, skip_prompt=True, **decode)
    result = model.generate(
        **inputs, streamer=streamer, max_new_tokens=max_tokens,
        do_sample=False, num_beams=1, return_dict_in_generate=False,
    )
    if gated and streamer.gates != 2:
        raise RuntimeError("Missing CPU checkpoints")
    tokens = result[0, prompt_length:].tolist()

    # Compare the streamed text with a separate decode of the generated suffix.
    answer = tokenizer.decode(tokens, **decode)
    if not 0 < len(tokens) <= max_tokens or not answer.strip() or answer != "".join(pieces):
        raise RuntimeError("Generated tokens and streamed answer did not agree")
    reason = "stop" if tokens[-1] == tokenizer.eos_token_id else "length"
    return answer, reason, len(tokens), len(pieces)


def save_completion(question, answer):
    # Record what was actually tokenized. The GTK test independently checks
    # the attachment wrapper against the bytes it put in the file chooser.
    (output / "model-input.txt").write_bytes(question.encode("utf-8"))
    publish("answer.txt", answer)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, data):
        content = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        if self.path == "/__control/health":
            return self.reply(200, {"ok": True})
        if self.path != "/v1/models":
            return self.reply(404, {"error": {"message": "Unknown endpoint"}})
        self.reply(200, {"object": "list", "data": [{
            "object": "model", "id": MODEL, "owned_by": "HuggingFaceTB",
            "architecture": {"input_modalities": ["text"]},
            "providers": [{"provider": "cpu", "supports_tools": False,
                           "context_length": model.config.max_position_embeddings}],
        }, tool_provider.CATALOG]})

    def do_POST(self):
        if self.path != "/v1/chat/completions":
            return self.reply(404, {"error": {"message": "Unknown endpoint"}})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 128 * 1024:
                raise ValueError("Bad request size")
            body = json.loads(self.rfile.read(size))
            if body["model"].split(":", 1)[0] == tool_provider.MODEL:
                return tool_provider.serve(self, body, output)
            messages = read_messages(body)
            stream = body.get("stream") is True
            requested = body.get("max_completion_tokens") or body.get("max_tokens") or MAX_TOKENS
            if type(requested) is not int or requested < 1:
                raise ValueError("Invalid token budget")
        except (KeyError, TypeError, ValueError, AttributeError):
            return self.reply(400, {"error": {"message": "Invalid text completion request"}})

        question = messages[-1]["content"]
        receipt = stream and messages[-1]["role"] == "user" and (
            question == PROMPT or question.endswith("\n\n" + PROMPT)
        )
        info = {"id": "chatcmpl-" + uuid4().hex, "model": MODEL, "created": int(time.time())}
        if receipt:
            with (output / "cpu-requests.txt").open("a") as record:
                print(info["id"], file=record)
            try:
                (output / "cpu-started").touch(exist_ok=False)
            except FileExistsError:
                return self.reply(409, {"error": {"message": "Repeated CPU generation"}})

        def chunk(delta, reason=None):
            choice = {"index": 0, "delta": delta, "finish_reason": reason}
            data = {**info, "object": "chat.completion.chunk", "choices": [choice]}
            self.wfile.write(b"data: " + json.dumps(data).encode() + b"\n\n")
            self.wfile.flush()

        try:
            if stream:
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                chunk({"role": "assistant", "content": ""})
            emit = (lambda text: chunk({"content": text})) if stream else None
            answer, reason, generated, parts = complete(messages, emit, min(MAX_TOKENS, requested), receipt)
            if not stream:
                choice = {"index": 0, "message": {"role": "assistant", "content": answer},
                          "finish_reason": reason}
                return self.reply(200, {**info, "object": "chat.completion", "choices": [choice]})
            chunk({}, reason)
            self.wfile.write(b"data: [DONE]\n\n")
            self.wfile.flush()
            if receipt:
                save_completion(question, answer)
                print(f"Verified CPU generation: {generated} tokens, {parts} chunks", flush=True)
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception as exc:
            print("CPU generation failed:", type(exc).__name__, flush=True)
            if not stream:
                self.reply(500, {"error": {"message": "Generation failed"}})
            # Never finish a failed SSE response or publish partial text.


if __name__ == "__main__":
    output = Path(sys.argv[1])
    output.mkdir(parents=True, exist_ok=True)
    model, tokenizer = load_model()
    # The next desktop process may need the catalog while inference waits.
    with ThreadingHTTPServer(("127.0.0.1", 8788), Handler) as server:
        print(f"Ready: {MODEL} at {REVISION}, CPU, verified SHA-256 {WEIGHTS_SHA256}", flush=True)
        server.serve_forever()
