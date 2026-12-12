from dataclasses import dataclass


@dataclass
class TransformerConfig:
    model_id: str = "just-a-human-native"
    version: str = "v1.0.0-gpu-768d"
    vocab_size: int = 32000
    hidden_dim: int = 768
    num_layers: int = 12
    num_heads: int = 12
    ffn_dim: int = 3072
    context_length: int = 2048
    rms_norm_eps: float = 1e-5
    rope_theta: float = 10000.0
    tie_embeddings: bool = True
