"""Nastavenia skenera. Všetko, čo sa bežne mení, je na jednom mieste."""

TIMEZONE = "Europe/Bratislava"
SCAN_HOUR = 8            # denný sken o 8:00
SCAN_MINUTE = 0
PORT = 8765

# Hlavné burzy v USA: NYSE, NYSE American a tri segmenty Nasdaqu
EXCHANGES = ["NYQ", "ASE", "NMS", "NGM", "NCM"]

MIN_YIELD = 1.5          # % - nižší výnos sa do zoznamu nedostane
MIN_MARKET_CAP = 1e9     # USD, akcie
MIN_ETF_ASSETS = 1e9     # USD, ETF
STABLE_YEARS = 20        # hranica pre označenie "20+ rokov"

WORKERS = 8              # súbežné požiadavky na Yahoo, radšej nezvyšovať
MIN_SUCCESS = 0.80       # ak sa stiahne menej, sken sa neuloží a ostanú staré dáta
