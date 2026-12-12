from fastapi import FastAPI
from pydantic import BaseModel
import torch
from .config import TransformerConfig
from .transformer import JustAHumanTransformer

app = FastAPI(title="JUST A HUMAN MODEL — PyTorch Native LLM Service")
cfg = TransformerConfig()
model = JustAHumanTransformer(cfg)


class GenerateRequest(BaseModel):
    token_ids: list[int]
    max_new_tokens: int = 32


@app.get("/health")
def health():
    return {
        "model_version": cfg.version,
        "parameters": sum(p.numel() for p in model.parameters()),
        "cuda_available": torch.cuda.is_available(),
    }


@app.post("/generate")
def generate(req: GenerateRequest):
    model.eval()
    idx = torch.tensor([req.token_ids[-cfg.context_length:]], dtype=torch.long)
    with torch.no_grad():
        for _ in range(req.max_new_tokens):
            logits, _ = model(idx)
            next_tok = torch.argmax(logits[:, -1, :], dim=-1, keepdim=True)
            idx = torch.cat([idx, next_tok], dim=1)
    return {"generated_ids": idx[0, len(req.token_ids):].tolist()}
