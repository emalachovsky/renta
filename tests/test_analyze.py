import unittest
from datetime import date, datetime, timedelta

import app
from renta import scan
from renta.analyze import analyze, frequency, score, split_specials, streaks

TODAY = date(2026, 12, 25)


def quarterly(first, last, amount=lambda y: 1.0 + 0.05 * (y - 1990), skip=()):
    return [(date(y, m, 10), round(amount(y), 4)) for y in range(first, last + 1)
            for m in (3, 6, 9, 12) if (y, m) not in skip]


class Dividends(unittest.TestCase):
    def test_growing_payer_is_uncut(self):
        self.assertEqual(streaks(quarterly(2000, 2026), TODAY), (27, 27, None))

    def test_cut_resets_streak(self):
        p = quarterly(2000, 2026, lambda y: 2.0 if y < 2020 else 1.0)
        self.assertEqual(streaks(p, TODAY), (27, 6, 2020))

    def test_skipped_quarter_is_a_cut(self):
        self.assertEqual(streaks(quarterly(2000, 2026, skip={(2015, 6)}), TODAY)[2], 2015)

    def test_missing_year_ends_paying_streak(self):
        p = [x for x in quarterly(2000, 2026) if x[0].year != 2010]
        self.assertEqual(streaks(p, TODAY)[0], 16)

    def test_change_to_monthly_is_not_a_cut(self):
        p = quarterly(2010, 2019, lambda y: 3.0) + [
            (date(y, m, 10), 1.0) for y in range(2020, 2027) for m in range(1, 13)]
        self.assertIsNone(streaks(p, TODAY)[2])
        self.assertEqual(frequency(p), 12)

    def test_special_dividend_is_separated(self):
        p = quarterly(2020, 2026) + [(date(2026, 12, 20), 30.0)]
        self.assertEqual([a for _, a in split_specials(p)[1]], [30.0])

    def test_annual_to_quarterly_keeps_streak(self):
        p = [(date(y, 11, 13), a) for y, a in zip(range(2002, 2008), (.24, .4, .55, .67, 1.0, 1.5))]
        p += quarterly(2008, 2026, lambda y: 0.4 + 0.05 * (y - 2008))
        self.assertEqual(streaks(split_specials(p)[0], TODAY), (25, 25, None))

    def test_real_doubling_is_not_special(self):
        p = quarterly(2020, 2026, lambda y: 1.0 if y < 2024 else 2.0)
        self.assertEqual(split_specials(p)[1], [])


class Rows(unittest.TestCase):
    def row(self, payments, **extra):
        prices = [(TODAY - timedelta(weeks=w), 100.0) for w in range(400, -1, -1)]
        base = {**dict(symbol="X", name="X", type="Akcia", sector="Utilities", price=100.0, eps=12.0,
                       fpe=10.0, hi=120.0, lo=80.0, ma200=105.0, cap=5e10), **extra}
        return analyze(base, prices, payments, TODAY)

    def test_stable_badge_and_yield(self):
        r = score(self.row(quarterly(2000, 2026, lambda y: 1.0)), {"Utilities": 15.0})
        self.assertTrue(r["stable"])
        self.assertEqual((r["yield"], r["freq"], r["months"]), (4.0, 4, [3, 6, 9, 12]))
        self.assertEqual(r["flags"], [])
        self.assertEqual(r["verdict"], "fair")

    def test_price_drop_makes_verdict_good(self):
        r = self.row(quarterly(2000, 2026, lambda y: 1.0), price=85.0)
        self.assertEqual(score(r, {"Utilities": 15.0})["verdict"], "good")

    def test_19_years_is_not_stable(self):
        self.assertFalse(self.row(quarterly(2008, 2026, lambda y: 1.0))["stable"])

    def test_stopped_dividend_is_flagged_and_capped(self):
        r = score(self.row(quarterly(2000, 2025, lambda y: 1.0)[:-2] + [(date(2026, 3, 1), 1.0)]), {})
        self.assertIn("paused", r["flags"])
        self.assertLessEqual(r["s"]["total"], 45)


class Names(unittest.TestCase):
    def test_closed_end_funds(self):
        for name in ("BlackRock Enhanced Equity Dividend Trust", "Reaves Utility Income Fund"):
            self.assertTrue(scan.CLOSED_END.search(name), name)
        for name in ("Northern Trust Corporation", "Main Street Capital Corporation"):
            self.assertFalse(scan.CLOSED_END.search(name), name)

    def test_preferred_shares_and_notes_are_skipped(self):
        self.assertTrue(scan.NOT_COMMON.search("AT&T Inc. 5.35% GLB NTS DUE 2066"))
        self.assertFalse(scan.NOT_COMMON.search("The Coca-Cola Company"))


class Schedule(unittest.TestCase):
    def test_due_at_eight(self):
        at = lambda d, h, m=0: datetime(2026, 12, d, h, m, tzinfo=app.TZ)
        self.assertFalse(app.is_due(at(25, 7, 59), at(24, 8, 3)))
        self.assertTrue(app.is_due(at(25, 8, 0), at(24, 8, 3)))
        self.assertFalse(app.is_due(at(25, 12), at(25, 8, 3)))
        self.assertTrue(app.is_due(at(25, 7), at(23, 8, 3)))
        self.assertTrue(app.is_due(at(25, 7), None))


if __name__ == "__main__":
    unittest.main()
