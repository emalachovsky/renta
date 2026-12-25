"""Čisté výpočty nad históriou cien a dividend (bez siete, dajú sa testovať)."""
from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta
from statistics import median

from .config import STABLE_YEARS

SEVERE = {"paused", "cut", "payout", "highyield"}
NOT_PRICED = {"Dlhopisy", "Covered call a opčné", "Prioritné akcie", "Closed-End Fund"}


def lerp(x, points):
    """Lineárna interpolácia cez body [(x, skóre), ...] s orezaním na krajoch."""
    if x is None:
        return None
    if x <= points[0][0]:
        return float(points[0][1])
    for (x0, y0), (x1, y1) in zip(points, points[1:]):
        if x <= x1:
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return float(points[-1][1])


def weighted(parts):
    """Vážený priemer z [(váha, skóre|None)]; chýbajúce zložky sa vynechajú."""
    known = [(w, s) for w, s in parts if s is not None]
    total = sum(w for w, _ in known)
    return sum(w * s for w, s in known) / total if total else None


def split_specials(payments):
    """Oddelí mimoriadne dividendy, aby neskresľovali výnos a sériu rokov."""
    regular, special = [], []
    n = len(payments)
    for i, (day, amount) in enumerate(payments):
        before = [a for _, a in payments[max(0, i - 4):i]]
        after = [a for _, a in payments[i + 1:i + 5]]
        around = before + after
        is_special = False
        if len(before) >= 3:
            spike = amount > 1.8 * median(before)
            if after:
                is_special = spike and amount > 1.8 * median(after)
            else:
                is_special = amount > 2.5 * median(before)
        # dve výplaty tesne po sebe: mimoriadna je tá, čo sa viac líši od okolia
        if not is_special and len(around) >= 4:
            m = median(around)
            for j in (i - 1, i + 1):
                if 0 <= j < n and abs((payments[j][0] - day).days) < 18:
                    if abs(amount - m) > abs(payments[j][1] - m):
                        is_special = True
        (special if is_special else regular).append((day, amount))
    # jediná výplata v roku nie je mimoriadna (napr. prechod z ročnej na štvrťročnú)
    years = {d.year for d, _ in regular}
    back = [p for p in special if p[0].year not in years]
    return sorted(regular + back), [p for p in special if p not in back]


def frequency(payments):
    """Koľkokrát ročne sa vypláca, podľa posledných rozostupov."""
    if len(payments) < 2:
        return None
    last = payments[-5:]
    gap = median((b[0] - a[0]).days for a, b in zip(last, last[1:]))
    for limit, freq in ((20, 52), (45, 12), (135, 4), (270, 2)):
        if gap <= limit:
            return freq
    return 1


def yearly_rates(payments, is_etf):
    """Ročná sadzba za každý rok; None = rok zmeny frekvencie, neporovnáva sa."""
    by_year = defaultdict(list)
    for day, amount in payments:
        by_year[day.year].append(amount)
    rates = {}
    for year, amounts in by_year.items():
        c = len(amounts)
        if c > 13:
            freq = c
        elif c >= 10:
            freq = 12
        elif c >= 6:
            freq = None
        elif c >= 3:
            freq = 4
        else:
            freq = c
        if freq is None:
            rates[year] = None
        elif is_etf:
            rates[year] = sum(amounts) * freq / c
        else:
            rates[year] = median(amounts) * freq
    return rates


def streaks(payments, today, is_etf=False, current_rate=None):
    """(roky nepretržitej výplaty, roky bez zníženia, rok posledného zníženia)."""
    if not payments:
        return 0, 0, None
    rates = yearly_rates(payments, is_etf)
    this = today.year
    start = this if this in rates else this - 1
    paying, y = 0, start
    while y in rates:
        paying, y = paying + 1, y - 1
    first = y + 1

    tolerance = 0.90 if is_etf else 0.97
    full = [y for y in range(first, this) if rates[y] is not None]
    cuts = [b for a, b in zip(full, full[1:]) if rates[b] < tolerance * rates[a]]
    if not is_etf:
        if current_rate and full and this in rates and current_rate < tolerance * rates[full[-1]]:
            cuts.append(this)
        # vynechaná štvrťročná výplata vnútri inak pravidelného radu
        for (d0, _), (d1, _), (d2, _) in zip(payments, payments[1:], payments[2:]):
            if 60 < (d1 - d0).days < 125 and 160 < (d2 - d1).days < 400 and d2.year >= first:
                later = [d for d, _ in payments if d > d2][:2]
                if len(later) == 2 and (later[1] - later[0]).days < 125:
                    cuts.append(d2.year)
    last_cut = max(cuts) if cuts else None
    no_cut = start - last_cut if last_cut else paying
    return paying, max(0, no_cut), last_cut


def growth5(payments, today, is_etf):
    """Priemerný ročný rast dividendy za 5 ukončených rokov v %."""
    rates = yearly_rates(payments, is_etf)
    a, b = rates.get(today.year - 6), rates.get(today.year - 1)
    if not a or not b:
        return None
    return ((b / a) ** 0.2 - 1) * 100


def median_yield(prices, payments, today, years=5):
    """Medián vlastného výnosu za posledných 5 rokov (aspoň 3 roky dát)."""
    out = []
    begin = today - timedelta(days=365 * years)
    first = payments[0][0] + timedelta(days=365) if payments else today
    for day, close in prices:
        if day < begin or day < first or not close:
            continue
        ttm = sum(a for d, a in payments if day - timedelta(days=365) < d <= day)
        if ttm:
            out.append(ttm / close * 100)
    return median(out) if len(out) >= 150 else None


def analyze(base, prices, payments, today: date):
    """Zloží jeden riadok tabuľky. Vráti None, ak dáta nestačia."""
    is_etf = base["type"] == "ETF"
    if not prices or len(payments) < 2 or not base.get("price"):
        return None
    regular, special = (payments, []) if is_etf else split_specials(payments)
    freq = frequency(regular)
    if not freq:
        return None

    price = base["price"]
    year_ago = today - timedelta(days=365)
    ttm = [(d, a) for d, a in regular if d > year_ago]
    ttm_sum = sum(a for _, a in ttm)
    # pri štvrťročných a mesačných platí posledná výplata, inak súčet za rok
    own = regular[-1][1] * freq if (freq in (4, 12) and not is_etf) else ttm_sum
    if is_etf:
        young = regular[0][0] > year_ago
        rate = (base.get("yahoo_yield") or 0) / 100 * price if young else ttm_sum
    else:
        quoted = base.get("yahoo_rate")
        rate = quoted if quoted and own and 0.6 < quoted / own < 1.7 else own
    if not rate:
        return None
    dy = rate / price * 100

    expected_gap = 365 / freq
    paused = (today - regular[-1][0]).days > expected_gap * 1.6 + 25
    paying, no_cut, last_cut = streaks(
        regular, today, is_etf, own if freq in (4, 12) else None)
    y5 = median_yield(prices, regular, today)
    g5 = growth5(regular, today, is_etf)

    eps = base.get("eps")
    special_eps = base.get("sector") in ("Real Estate", "Closed-End Fund") or base.get("bdc")
    payout = None
    if not is_etf and eps is not None:
        payout = rate / eps * 100 if eps > 0 else -1  # -1 = firma je v strate

    closes = [c for d, c in prices if d >= today - timedelta(days=365 * 3)]
    erosion = is_etf and len(closes) > 100 and closes[-1] < 0.75 * closes[0]

    # účtovný zisk býva skreslený odpismi, preto pri prekročení overíme aj očakávaný zisk
    fpe = base["fpe"] if (base.get("fpe") or 0) > 0 else None
    fwd_payout = round(dy * fpe) if fpe and not is_etf else None

    flags = []
    if paused:
        flags.append("paused")
    if last_cut and today.year - last_cut < 5 and not is_etf:
        flags.append("cut")
    if payout is not None and not special_eps and (payout > 100 or payout < 0) \
            and (fwd_payout is None or fwd_payout > 85):
        flags.append("payout")
    if dy > 10:
        flags.append("highyield")
    if erosion:
        flags.append("erosion")
    if base.get("hi") and price < 0.65 * base["hi"]:
        flags.append("falling")
    if paying < 5:
        flags.append("short")

    by_year = defaultdict(float)
    for d, a in payments:
        by_year[d.year] += a
    first_shown = today.year - 24
    monthly = {}
    for d, c in prices:
        if d >= today - timedelta(days=365 * 5):
            monthly[(d.year, d.month)] = (d, c)

    hi, lo = base.get("hi"), base.get("lo")
    return {
        "t": base["symbol"], "n": base["name"], "type": base["type"],
        "sector": base.get("sector") or "", "ex": base.get("exchange") or "",
        "price": round(price, 2), "chg": base.get("chg"),
        "cap": base.get("cap"), "fee": base.get("fee"),
        "yield": round(dy, 2), "rate": round(rate, 4), "freq": freq,
        "months": sorted({d.month for d, _ in ttm}),
        "last": regular[-1][0].isoformat(),
        "paying": paying, "nocut": no_cut, "lastcut": last_cut,
        "stable": paying >= STABLE_YEARS and no_cut >= STABLE_YEARS and not paused,
        "g5": None if g5 is None else round(g5, 1),
        "payout": None if payout is None else round(payout),
        "epsna": bool(special_eps),
        "fwdpayout": fwd_payout, "pe": base.get("pe"), "fpe": fpe,
        "hi": hi, "lo": lo, "ma200": base.get("ma200"),
        "y5": None if y5 is None else round(y5, 2),
        "special": bool([1 for d, _ in special if d > year_ago]),
        "flags": flags,
        "annual": [[y, round(v, 3)] for y, v in sorted(by_year.items()) if y >= first_shown],
        "hist": [[d.isoformat(), round(c, 2)] for d, c in monthly.values()],
    }


def score(row, sector_pe):
    """Doplní skóre 0-100: cena na nákup, kvalita dividendy a celkové."""
    price, dy = row["price"], row["yield"]
    is_etf = row["type"] == "ETF"

    vs_yield = lerp(dy / row["y5"], [(0.75, 0), (1.0, 50), (1.3, 100)]) if row["y5"] else None
    med, pe = sector_pe.get(row["sector"]), row["fpe"]
    vs_pe = None
    if not is_etf and not row["epsna"] and med and pe and pe > 0:
        vs_pe = lerp(pe / med, [(0.6, 100), (1.0, 50), (1.5, 0)])
    hi, lo = row["hi"], row["lo"]
    vs_range = 100 * (hi - price) / (hi - lo) if hi and lo and hi > lo else None
    if vs_range is not None:
        vs_range = max(0.0, min(100.0, vs_range))
    vs_ma = lerp(price / row["ma200"] - 1, [(-0.15, 100), (0, 50), (0.15, 0)]) if row["ma200"] else None
    # bez vlastnej histórie výnosu cenu nehodnotíme; pri dlhopisoch a opčných ETF
    # vyšší výnos odráža úroky a volatilitu, nie lacnú cenu
    comparable = vs_yield is not None and row["sector"] not in NOT_PRICED
    p = weighted([(40, vs_yield), (25, vs_pe), (20, vs_range), (15, vs_ma)]) if comparable else None

    years = lerp(row["paying"] if is_etf else row["nocut"], [(0, 0), (10, 50), (25, 100)])
    if is_etf:
        size = lerp((row["cap"] or 0) / 1e9, [(1, 30), (10, 70), (50, 100)])
        fee = lerp(row["fee"], [(0.05, 100), (0.35, 60), (0.8, 0)])
        steady = lerp(row["nocut"], [(0, 20), (5, 70), (10, 100)])
        q = weighted([(35, years), (25, size), (20, fee), (20, steady)])
    else:
        po = row["payout"]
        if row["epsna"] or po is None:
            pay = None
        else:
            if (po < 0 or po > 100) and row["fwdpayout"] is not None:
                po = max(row["fwdpayout"], 75)
            pay = 0.0 if po < 0 else lerp(po, [(50, 100), (75, 60), (100, 0)])
        grow = lerp(row["g5"], [(-3, 0), (0, 30), (8, 100)])
        size = lerp((row["cap"] or 0) / 1e9, [(1, 20), (10, 60), (100, 100)])
        sane = lerp(dy, [(5, 100), (10, 0)])
        q = weighted([(35, years), (25, pay), (20, grow), (10, size), (10, sane)])

    y = lerp(dy, [(1.5, 10), (4, 70), (6, 100), (9, 100), (12, 30)])
    total = weighted([(40, q), (35, p if p is not None else 40), (25, y)])
    if SEVERE & set(row["flags"]):
        total = min(total, 45)
    if "erosion" in row["flags"] or "short" in row["flags"]:
        total = min(total, 60)

    if "falling" in row["flags"]:
        total = min(total, 70)

    r = lambda v: None if v is None else round(v)
    row["s"] = {"total": r(total), "price": r(p), "quality": r(q), "yield": r(y)}
    row["parts"] = {"yield": r(vs_yield), "pe": r(vs_pe), "range": r(vs_range), "ma": r(vs_ma)}
    row["secpe"] = None if med is None or is_etf else round(med, 1)
    row["verdict"] = None if p is None else "good" if p >= 70 else "fair" if p >= 45 else "high"
    return row
