"""Run the stage-2 acceptance suite against pinned BGE-M3 weights on loopback.

Pass a directory containing Xenova/bge-m3 revision
4de13258303883538bd53b696b452bf8099f0858's onnx/model_int8.onnx (as
model_int8.onnx) and tokenizer.json. Needs Python, onnxruntime, numpy,
tokenizers, OpenSSL, and the regular stage-2 verification dependencies.
"""
import hashlib
import json
import os
import ssl
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

DIGESTS = {
    "model_int8.onnx": "a206e10e995aa2a833924bcd725ba5dd6c3425cd34bac3cf2b5677cd2a1c51d6",
    "tokenizer.json": "6710678b12670bc442b99edc952c4d996ae309a7020c1fa0096dd245c2faf790",
}


def load_encoder(model_dir):
    for name, expected in DIGESTS.items():
        with (model_dir / name).open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
                raise ValueError(f"Unexpected SHA-256 for {name}")
    ort.disable_telemetry_events()
    tokenizer = Tokenizer.from_file(str(model_dir / "tokenizer.json"))
    tokenizer.enable_padding(pad_id=tokenizer.token_to_id("<pad>"), pad_token="<pad>")
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = min(os.cpu_count() or 1, 4)
    session = ort.InferenceSession(str(model_dir / "model_int8.onnx"), opts, providers=["CPUExecutionProvider"])

    def encode(texts):
        batch = tokenizer.encode_batch(texts)
        inputs = {
            "input_ids": np.asarray([item.ids for item in batch], dtype=np.int64),
            "attention_mask": np.asarray([item.attention_mask for item in batch], dtype=np.int64),
        }
        hidden, = session.run(["last_hidden_state"], inputs)
        # BGE-M3 dense retrieval uses the normalized first token of each sequence.
        dense = hidden[:, 0, :]
        if dense.shape != (len(texts), 1024) or not np.isfinite(dense).all():
            raise ValueError("Invalid dense embedding")
        return (dense / np.linalg.norm(dense, axis=1, keepdims=True)).tolist()
    return encode


def run(model_dir):
    encode = load_encoder(model_dir)
    count = 0

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            nonlocal count
            if self.path != "/embeddings":
                self.send_error(404)
                return
            length = int(self.headers.get("Content-Length") or 0)
            if not 0 < length <= 2**20:
                self.send_error(400)
                return
            payload = json.loads(self.rfile.read(length))
            texts = payload.get("input")
            if (payload.get("model") != "BAAI/bge-m3" or not isinstance(texts, list)
                    or not 0 < len(texts) <= 64 or not all(isinstance(t, str) and 0 < len(t) <= 8192 for t in texts)):
                self.send_error(400)
                return
            vectors = encode(texts)
            count += len(vectors)
            data = json.dumps({"data": [{"index": i, "embedding": v} for i, v in enumerate(vectors)]}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    with tempfile.TemporaryDirectory() as tmp, HTTPServer(("127.0.0.1", 0), Handler) as server:
        cert, key = Path(tmp) / "cert.pem", Path(tmp) / "key.pem"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                        "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
                        "-keyout", str(key), "-out", str(cert)], check=True, capture_output=True)
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(cert, key)
        server.socket = tls.wrap_socket(server.socket, server_side=True)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        env = {**os.environ, "NODE_EXTRA_CA_CERTS": str(cert),
               "COLLIERS_KNOWLEDGE_E2E_BGE_URL": f"https://127.0.0.1:{server.server_port}"}
        try:
            suite = Path(__file__).with_name("colliers-ai-v2-knowledge-e2e.mjs")
            subprocess.run(["node", str(suite)], env=env, check=True)
            if not count:
                raise RuntimeError("The acceptance run did not request any real embeddings")
            print(f"Verified local ONNX inference for {count} input texts.", flush=True)
        finally:
            server.shutdown()
            thread.join()


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python3 bge-m3-local.py MODEL_DIRECTORY")
    run(Path(sys.argv[1]))
