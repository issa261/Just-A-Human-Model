# JUST A HUMAN MODEL — System Architecture

## 1. Runtime Reality vs. Cloud GPU Scale
- **Active Container Host**: 2 x86_64 CPU cores, ~4.0 GiB RAM, no attached GPU/TPU, Python stdlib only (`torch` is not installed in the sandbox).
- **Live Native Transformer Engine (`/server/native_model/*`)**: Runs in-process inside the Node.js/Express server using `Float32Array` tensors (Decoder-only Transformer: Token Embedding, Rotary Positional Encoding `RoPE`, Causal Multi-Head Attention with KV Cache, `RMSNorm`, `SwiGLU` FFN, Weight-Tied `LMHead`, Cross-Entropy Backpropagation, AdamW Optimizer, Cosine LR Schedule, Gradient Clipping, and SHA-256 Weight Serialization).
- **Cloud GPU Blueprint (`/python/native_llm/*`)**: Production PyTorch + FastAPI implementation ready for GPU/Vertex AI training and Cloud Run container deployment (`/deploy/Dockerfile`, `/deploy/cloudbuild.yaml`).

## 2. Strict Separation of Concerns
1. **Model Weights (`/storage/models`, `/storage/checkpoints`, `/storage/tokenizers`)**: Stores binary/JSON weight snapshots locked to the Arabic BPE Tokenizer `vocabHash`.
2. **Permanent Structured Knowledge (`/storage/knowledge`)**: Independent document store + chunker + hybrid lexical/vector RAG retrieval (`intelligence-core / records` in Firestore + local knowledge index).
3. **Long-Term Conversational Memory (`/storage/knowledge/memories.json`, `sessions.json`)**: Session transcripts and important user facts isolated from model weights.
4. **Cognitive Orchestrator**: Coordinates task routing, memory recall, hybrid RAG retrieval, Arabic prompt formatting, and Direct Native Transformer execution.
5. **Neural Brain Telemetry (`/api/brain/stream`)**: Real-time SSE stream emitting all 15 neural, cognitive, training, and evaluation events keyed by `request_id` and `model_version`.
