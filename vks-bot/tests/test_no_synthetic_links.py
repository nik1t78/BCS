"""Regression checks: VKS links must come from the provider, never be fabricated."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
for module in ("bot_pw.py",):
    source = (ROOT / module).read_text(encoding="utf-8")
    assert "fallback_local_link" not in source, f"{module} still defines a synthetic link fallback"
    assert "random.choices" not in source, f"{module} still generates fake room ids/passwords"

server = (ROOT / "server.py").read_text(encoding="utf-8")
assert "from bot_pw import VkxBotPlaywright" in server
assert 'ENGINE = "playwright"' in server
assert 'result.pop("fallback_link", None)' in server
assert "Комната SaluteJazz не создана" in server
print("VKS Playwright synthetic-link regression checks passed.")
