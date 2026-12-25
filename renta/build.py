"""Zabalí stránku, štýly, skript a posledné dáta do jedného súboru index.html.

Spustenie:  python -m renta.build
"""
from __future__ import annotations

from .scan import OUT

WEB = OUT.parent.parent
TARGET = WEB.parent / "index.html"


def build():
    html = (WEB / "index.html").read_text("utf-8")
    css = (WEB / "style.css").read_text("utf-8")
    js = (WEB / "app.js").read_text("utf-8")
    # "<" v dátach by mohlo predčasne ukončiť značku script
    data = OUT.read_text("utf-8").replace("<", "\\u003c")
    parts = {
        '<link rel="stylesheet" href="style.css">': f"<style>\n{css}</style>",
        '<script src="app.js"></script>':
            f'<script id="snapshot" type="application/json">{data}</script>\n<script>\n{js}</script>',
    }
    for old, new in parts.items():
        if html.count(old) != 1:
            raise SystemExit(f"V stránke chýba {old}")
        html = html.replace(old, new)
    TARGET.write_text(html, "utf-8")
    return TARGET


if __name__ == "__main__":
    path = build()
    print(f"{path.name}: {path.stat().st_size / 1e6:.1f} MB")
