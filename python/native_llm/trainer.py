import torch
from .transformer import JustAHumanTransformer


def train_epoch(
    model: JustAHumanTransformer,
    dataloader,
    lr: float = 3e-4,
    weight_decay: float = 0.01,
    grad_clip: float = 1.0,
    device: str = "cuda",
):
    model.to(device).train()
    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=weight_decay)
    history = []
    for step, (x, y) in enumerate(dataloader, start=1):
        x, y = x.to(device), y.to(device)
        optimizer.zero_grad()
        _, loss = model(x, targets=y)
        loss.backward()
        grad_norm = torch.nn.utils.clip_grad_norm_(model.parameters(), grad_clip)
        optimizer.step()
        history.append({"step": step, "loss": float(loss.item()), "grad_norm": float(grad_norm)})
    return history
