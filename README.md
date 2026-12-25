# Renta – dividendové akcie a ETF z USA

Webová aplikácia, ktorá každé ráno o 8:00 (alebo po stlačení tlačidla) prehľadá NYSE, NYSE American a Nasdaq, vyhodnotí dividendové akcie a ETF a pomôže naplánovať mesačnú rentu.

## Čo vie

- **Sken búrz:** akcie s trhovou hodnotou od 1 mld. $ a ETF s majetkom od 1 mld. $, výnos aspoň 1,5 %. Trvá približne minútu.
- **Prehľadná tabuľka:** výnos, počet výplat a mesiace výplaty, roky bez zníženia, rast dividendy, výplatný pomer, P/E a skóre.
- **Označenie ★ 20+:** aspoň 20 rokov nepretržitej výplaty a 20 rokov bez zníženia bežnej dividendy.
- **Cena na nákup:** výhodná, férová alebo vysoká podľa vlastnej histórie titulu a sektora.
- **Varovania:** nedávne zníženie, dividenda nad zisk, výnos nad 10 %, prudký pokles ceny a ďalšie.
- **Moja renta:** kapitál, cieľová suma, limit na sektor, príjem po mesiacoch a kontrola portfólia po každom skene.

## Spustenie na počítači

Treba Python 3.9 alebo novší. V termináli najprv prejdi do priečinka projektu (`cd cesta/k/projektu`).

```bash
sh start.sh
```

Vo Windows:

```bash
pip install -r requirements.txt
python app.py
```

Aplikácia sa otvorí na http://localhost:8765. Sken o 8:00 prebehne, kým je spustená. Ak bola ráno vypnutá, zmeškaný sken dobehne po štarte.

## Spustenie na GitHube (bez zapnutého počítača)

1. Nahraj projekt do vetvy `main` svojho repozitára.
2. V repozitári otvor **Settings → Pages** a ako zdroj zvoľ **GitHub Actions**.
3. V **Actions → Denný sken a zverejnenie** klikni na **Run workflow**.

GitHub potom spúšťa sken každý deň o 8:00 slovenského času a výsledok zverejní na `https://<meno>.github.io/<repozitár>/`. Tlačidlo **Prehľadať teraz** tam otvorí stránku, kde sken spustíš ručne.

- GitHub môže plánovaný beh o niekoľko minút oneskoriť.
- Vo verejnom repozitári plánované behy vypne po 60 dňoch bez aktivity. Znova ich zapneš v záložke Actions.
- Stránka na GitHub Pages je verejná. Portfólio na nej nie je, ukladá sa iba v tvojom prehliadači.
- Yahoo môže servery GitHubu občas odmietnuť. Vtedy sken skončí chybou a ostanú predošlé dáta.

## Samostatný index.html

`index.html` v koreni je celá aplikácia aj s poslednými dátami v jednom súbore. Otvoríš ho dvojklikom alebo ho zverejníš kdekoľvek. Dáta sa v ňom samy neobnovujú, novú verziu vytvoríš po skene takto:

```bash
python -m renta.build
```

## Skóre

| Zložka | Váha | Z čoho sa počíta |
|---|---|---|
| Kvalita dividendy | 40 % | roky bez zníženia, výplatný pomer, rast za 5 rokov, veľkosť, primeranosť výnosu |
| Cena na nákup | 35 % | výnos oproti 5-ročnému mediánu, P/E oproti sektoru, ročné rozpätie, 200-dňový priemer |
| Výška výnosu | 25 % | najviac bodov pri 6 až 9 % |

Titul s vážnym varovaním má najviac 45 bodov. Výpočet je v [renta/analyze.py](renta/analyze.py), prahy skenu a čas v [renta/config.py](renta/config.py).

## Na čo myslieť ako investor zo Slovenska

- **Americké ETF** (SCHD, VYM, JEPI…) väčšinou nemajú dokument KID, preto ich drobný investor v EÚ [bežne nekúpi](https://www.interactivebrokers.ie/support/faq/content/priips-overview-1117389637). Hľadajú sa ich európske UCITS obdoby.
- **Daň z dividend:** s formulárom W-8BEN sa zvyčajne zráža 15 % namiesto 30 %. Sadzbu v aplikácii vieš zmeniť. Slovenské daňové priznanie over s poradcom.
- **Americká daň z dedičstva** sa môže týkať aj cudzincov s americkými aktívami [nad 60 000 $](https://www.irs.gov/individuals/international-taxpayers/some-nonresidents-with-u-s-assets-must-file-estate-tax-returns). Pri väčšom portfóliu to rieš s daňovým poradcom.
- **Kurz:** dividendy prichádzajú v dolároch, renta v eurách sa mení s kurzom.

## Obmedzenia dát

Dáta pochádzajú z neoficiálneho rozhrania Yahoo Finance, sú určené na osobné použitie a môžu obsahovať chyby. História siaha po rok 1980. Po odčlenení časti firmy môže séria vyzerať ako prerušená. Pred nákupom si údaje over na stránke firmy.

Aplikácia je informačný nástroj, nie investičné poradenstvo.

## Testy

```bash
python -m unittest discover -s tests -t .
```
