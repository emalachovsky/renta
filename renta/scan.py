"""Prehľadá burzy cez Yahoo Finance a uloží web/data/latest.json.

Spustenie:  python -m renta.scan
"""
from __future__ import annotations

import json
import os
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path
from statistics import median
from zoneinfo import ZoneInfo

import requests

from . import config
from .analyze import analyze, score

OUT = Path(__file__).resolve().parent.parent / "web" / "data" / "latest.json"
SCREENER = "https://query1.finance.yahoo.com/v1/finance/screener"
CHART = "https://query2.finance.yahoo.com/v8/finance/chart/"
SECTORS = [
    "Technology", "Consumer Cyclical", "Healthcare", "Real Estate", "Utilities",
    "Communication Services", "Financial Services", "Energy", "Basic Materials",
    "Industrials", "Consumer Defensive",
]
# prioritné akcie, dlhopisové tituly a warranty nie sú bežné akcie
NOT_COMMON = re.compile(r"\d\s?%|\bnotes?\b|\bnts\b|preferred|\bpfd\b|debenture|warrant|\bdue 20\d\d", re.I)
BDC = re.compile(r"capital corp|lending|\bbdc\b|business development|investment corp", re.I)
# uzavreté fondy sa obchodujú ako akcie, ale výplaty môžu ísť aj z majetku fondu
CLOSED_END = re.compile(r"(?<!lending )\bfund\b|\b(?:equity|dividends?|income|opportunit\w+|premium|term|municipal|muni|energy|"
                        r"utilit\w+|technology|health\w*|resources|infrastructure|allocation|small-cap)\b.*\btrust\b", re.I)
ETF_GROUPS = [
    ("Covered call a opčné", r"covered call|buywrite|option|premium|yieldmax|yieldboost|0dte|enhanced|high income"),
    ("Prioritné akcie", r"preferred"),
    ("Dlhopisy", r"bond|treasury|t-bill|\bbill|muni|corporate|credit|fixed|aggregate|mortgage|mbs|\bclo\b|loan|"
                 r"floating|\btips\b|debt|duration|ultra-?short|short-term|short maturity|high yield corp|\bbd\b|"
                 r"government|securitized|inflation|maturity|0-3 month|core plus|ibonds|bulletshares|total return|"
                 r"multi-?sector|variable rate|(?:flexible|strategic|active) income|(?<!equity )income etf|convertible"),
    ("Reality (REIT)", r"reit|real estate"),
    ("Dividendové", r"dividend|\bdiv\b|high yield|aristocrat|equity income|shareholder yield"),
    ("Medzinárodné", r"international|\bintl\b|emerging|europe|japan|world|global|eafe|ex-us|ex us|ex-u\.s|china|"
                     r"brazil|korea|taiwan|canada|developed|foreign|pacific|msci (?!usa)"),
]


class ScanError(RuntimeError):
    pass


def _screen(client, quote_type, clauses, sort_field):
    """Načíta všetky stránky jedného dopytu skrínera."""
    offset, found = 0, []
    while True:
        body = {"offset": offset, "size": 250, "sortField": sort_field, "sortType": "DESC",
                "quoteType": quote_type, "query": {"operator": "AND", "operands": clauses},
                "userId": "", "userIdType": "guid"}
        for attempt in range(4):
            try:
                resp = client.post(SCREENER, body=body, params={
                    "corsDomain": "finance.yahoo.com", "formatted": "false",
                    "lang": "en-US", "region": "US"})
                result = resp.json()["finance"]["result"][0]
                break
            except Exception as exc:  # sieť, limit požiadaviek alebo zmena formátu
                if attempt == 3:
                    raise ScanError(f"Yahoo skríner neodpovedá: {exc}") from exc
                time.sleep(3 * (attempt + 1))
        quotes = result.get("quotes") or []
        found += quotes
        offset += 250
        if not quotes or offset >= result.get("total", 0):
            return found


def _op(name, *operands):
    return {"operator": name, "operands": list(operands)}


def _num(value, digits=2):
    return round(value, digits) if isinstance(value, (int, float)) else None


def _base(q, kind, sector):
    name = q.get("longName") or q.get("shortName") or q["symbol"]
    if sector == "Financial Services" and CLOSED_END.search(name):
        sector = "Closed-End Fund"
    return {
        "symbol": q["symbol"], "name": name, "type": kind, "sector": sector,
        "exchange": q.get("fullExchangeName"),
        "price": q.get("regularMarketPrice"), "chg": _num(q.get("regularMarketChangePercent")),
        "cap": q.get("marketCap") if kind == "Akcia" else q.get("netAssets"),
        "fee": q.get("netExpenseRatio"),
        "yahoo_rate": q.get("dividendRate"), "yahoo_yield": q.get("dividendYield"),
        "eps": q.get("epsTrailingTwelveMonths"),
        "pe": _num(q.get("trailingPE"), 1), "fpe": _num(q.get("forwardPE"), 1),
        "hi": q.get("fiftyTwoWeekHigh"), "lo": q.get("fiftyTwoWeekLow"),
        "ma200": _num(q.get("twoHundredDayAverage")),
        "volume": q.get("averageDailyVolume3Month") or 0,
        "bdc": sector == "Financial Services" and bool(BDC.search(name)),
    }


def universe(client):
    """Všetky akcie a ETF, ktoré prejdú základným sitom."""
    items = {}
    exchanges = _op("OR", *[_op("EQ", "exchange", e) for e in config.EXCHANGES])
    for sector in SECTORS:
        for q in _screen(client, "EQUITY", [
            _op("EQ", "region", "us"), exchanges, _op("EQ", "sector", sector),
            _op("GT", "forward_dividend_yield", config.MIN_YIELD),
            _op("GT", "intradaymarketcap", config.MIN_MARKET_CAP),
        ], "intradaymarketcap"):
            label = f"{q.get('shortName', '')} {q.get('longName', '')}"
            if re.search(r"-(P|W|U|R)", q["symbol"]) or NOT_COMMON.search(label):
                continue
            items[q["symbol"]] = _base(q, "Akcia", sector)
    for q in _screen(client, "ETF", [
        _op("EQ", "region", "us"), _op("GT", "fundnetassets", config.MIN_ETF_ASSETS),
    ], "fundnetassets"):
        if (q.get("dividendYield") or 0) < config.MIN_YIELD:
            continue
        name = q.get("longName") or q.get("shortName") or ""
        group = next((g for g, rx in ETF_GROUPS if re.search(rx, name, re.I)), "Akciové a zmiešané")
        items[q["symbol"]] = _base(q, "ETF", group)
    return drop_duplicates(items)


def drop_duplicates(items):
    """Z viacerých tried akcií tej istej firmy nechá tú najobchodovanejšiu."""
    best = {}
    for base in items.values():
        key = (base["type"], base["name"])
        if key not in best or base["volume"] > best[key]["volume"]:
            best[key] = base
    return {b["symbol"]: b for b in best.values()}


_local = threading.local()


def history(symbol):
    """Týždenné ceny a všetky dividendy od roku 1980 (mesačný interval výplaty zlučuje)."""
    if not hasattr(_local, "session"):
        _local.session = requests.Session()
        _local.session.headers["User-Agent"] = "Mozilla/5.0"
    params = {"period1": 315532800, "period2": int(time.time()), "interval": "1wk", "events": "div,split"}
    for attempt in range(4):
        try:
            r = _local.session.get(CHART + symbol, params=params, timeout=25)
            if r.status_code == 404:
                return None
            r.raise_for_status()
            data = r.json()["chart"]["result"][0]
            break
        except (requests.RequestException, KeyError, TypeError, ValueError):
            if attempt == 3:
                return None
            time.sleep(2 * 2 ** attempt)
    day = lambda ts: (datetime(1970, 1, 1) + timedelta(seconds=int(ts))).date()
    closes = data["indicators"]["quote"][0].get("close") or []
    prices = [(day(t), c) for t, c in zip(data.get("timestamp") or [], closes) if c]
    events = (data.get("events") or {}).get("dividends") or {}
    payments = sorted((day(e["date"]), e["amount"]) for e in events.values() if e.get("amount"))
    return prices, payments


def eur_usd():
    data = requests.get(CHART + "EURUSD=X", params={"range": "5d", "interval": "1d"},
                        headers={"User-Agent": "Mozilla/5.0"}, timeout=25).json()
    return data["chart"]["result"][0]["meta"]["regularMarketPrice"]


def run(progress=lambda done, total, text: None):
    from yfinance.data import YfData  # rieši cookie a crumb pre skríner

    started = time.time()
    progress(0, 0, "Prehľadávam burzy NYSE a Nasdaq")
    items = universe(YfData())
    if len(items) < 100:
        raise ScanError(f"Skríner vrátil iba {len(items)} titulov, dáta neukladám.")
    fx = eur_usd()

    today = datetime.now(ZoneInfo(config.TIMEZONE)).date()
    rows, failed, done = [], 0, 0
    with ThreadPoolExecutor(config.WORKERS) as pool:
        jobs = {pool.submit(history, s): base for s, base in items.items()}
        for job in as_completed(jobs):
            done += 1
            data = job.result()
            if data is None:
                failed += 1
            else:
                row = analyze(jobs[job], data[0], data[1], today)
                if row and row["yield"] >= config.MIN_YIELD:
                    rows.append(row)
            if done % 10 == 0 or done == len(items):
                progress(done, len(items), "Sťahujem históriu dividend")
    if failed > (1 - config.MIN_SUCCESS) * len(items):
        raise ScanError(f"Nepodarilo sa stiahnuť {failed} z {len(items)} titulov, ostávajú predošlé dáta.")

    groups = {}
    for r in rows:
        if r["type"] == "Akcia" and r["fpe"] and 0 < r["fpe"] < 100:
            groups.setdefault(r["sector"], []).append(r["fpe"])
    sector_pe = {k: median(v) for k, v in groups.items() if len(v) >= 5}
    rows = sorted((score(r, sector_pe) for r in rows), key=lambda r: -r["s"]["total"])

    payload = {"generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
               "eurusd": round(fx, 4), "scanned": len(items), "failed": failed,
               "seconds": round(time.time() - started), "rows": rows}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    tmp = OUT.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False), "utf-8")
    os.replace(tmp, OUT)
    return payload


if __name__ == "__main__":
    def show(done, total, text):
        if not total or done % 200 == 0 or done == total:
            print(f"{text} {done}/{total}" if total else text, flush=True)
    try:
        out = run(show)
    except ScanError as exc:
        sys.exit(f"CHYBA: {exc}")
    print(f"Hotovo: {len(out['rows'])} titulov za {out['seconds']} s, nestiahnutých {out['failed']}")
