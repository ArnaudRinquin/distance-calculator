# Distances v2: prototypes

Prototypes only. Nothing is deployed and nothing is on main. Stack: Astro 5, strict TypeScript and vanilla client scripts, no UI framework. All the code is in `v2/` so the old React app at the repo root still works.

## Run

```bash
cd v2
pnpm install
pnpm dev        # http://localhost:4321  →  /, /proto/a, /proto/b, /proto/c, /proto/d
pnpm build      # astro check + static build
```

## What every prototype has

All four share `src/lib/`:

- **Input:** a single pair, or many pairs pasted from Excel (tab-separated) or imported as CSV (`;` or `,`).
- **Distances:** road km plus duration, and air km (haversine).
- **Geocoding check:** shows the address that was actually matched, its precision (address / postcode / town), a confidence score, notes (CEDEX, homonyms) and alternatives you can pick.
- **Totals.**
- **Export:** CSV (UTF-8 with BOM, `;`, decimal comma) and XLSX (real numbers, frozen header, TOTAL row).
- **Saved in the browser:** localStorage, plus JSON export and restore of the saved state.
- **Data source toggle:** "Simulé" is deterministic offline mock data. "API gratuites" is real data from the IGN Géoplateforme (BAN) and the OSRM demo server.
- **Deduplication cache:** an address or route that repeats is looked up only once. Prototypes A and C show the count.

Sample data: 14 fictional commuters going to 2 sites near Tours. It includes these traps:

- postcode only (37540; 37250 = 3 towns)
- town only
- a CEDEX address
- "Saint-Cyr" (homonyms)
- a duplicate row
- an address that can't be found
- a Paris → Tours commute

## The 4 prototypes

| | Idea | Strength | Weakness | Screens |
|---|---|---|---|---|
| **A · Tableur** `/proto/a` | Spreadsheet grid. Paste from Excel and the road / air / duration columns fill themselves, Excel style. An inspector on the right shows the matched address and alternatives. Totals row stays at the bottom. | Closest to the old macro: no learning curve, keyboard-driven (Enter = next row), edit a cell and it recomputes. | Recomputes on every edit, which hurts with a paid API. Addresses are checked one row at a time and suspicious ones are easy to miss. | `docs/screens/a2-pasted.jpg`, `a3-live.jpg` (real APIs) |
| **B · Calculette + journal** `/proto/b` | Big editorial form for one pair, with very large numbers and the matched address shown under each field. A "Journal" keeps the history: grouped by day, filterable, with totals and export. Bulk paste is an option. | Best for quick one-off calculations and client demos. Frequent destinations become one-click chips. | Bulk is a second-class feature. Not suited to hundreds of employees. | `b1-calc.jpg`, `b2-bulk.jpg` |
| **C · Assistant par lot** `/proto/c` | Four-step wizard: import → map columns → check the *unique* addresses (filters: to check / not found / OK; pick an alternative or correct inline) → results per work site + detail + export. | Most reliable for the commute use case: you fix suspicious matches *before* paying for routes. Deduplication is visible ("28 addresses → 15 unique → 13 requests saved"), and so are per-site subtotals. | Too much ceremony for 3 rows. Fixing something after computing means going back a step. | `c1-import.jpg`, `c2-columns.jpg`, `c3-check.jpg`, `c5-reloaded.jpg` |
| **D · Carte** `/proto/d` | Full map (Leaflet). Each home is linked to its site by a dashed line. Side list grouped by site with subtotals. Click a person to focus the route, see a km label and pick an alternative. | Misplaced addresses jump out (an outlier point). The most readable for a client and great for showing a site's catchment area. | Not dense enough for 500 rows. Needs a base map (cost / quota in production). Lines are straight: no road geometry yet. | `d1-map.jpg`, `d2-selected.jpg` |

Summary page: `docs/screens/index.jpg`.

## Data sources: trade-off per prototype (not decided)

- **Google Maps (what was asked).** Geocoding API plus Routes API "Compute Route Matrix".
  - Needs a key hidden behind a Netlify function.
  - Billed per element (origins × destinations). The Essentials tier has about 10k free elements a month, then about $5 per 1,000 at the first tier. *Unconfirmed: from search snippets of Google's pricing page, recheck the current price list.*
  - Best quality worldwide, and the only option that covers the old `gCountry` / `gCapital` / international lookups.
  - **Do not reuse the key embedded in the old .xlsm** (it belongs to the friend's former employer).
- **Free, France.** Géoplateforme IGN geocoder `data.geopf.fr/geocodage`, which replaces `api-adresse.data.gouv.fr`.
  - That old domain was announced as shut down from early 2026 but still answered on 2026-12-16.
  - Same BAN data, no key, called directly from the browser (CORS OK). An older FAQ gives ~50 req/s per IP; the current limit on geopf is not confirmed.
  - Very good on French addresses. It can still return false positives. Real-mode results on the sample:
    - "Lieu-dit Les Fourneaux, Bourg-Inconnu" was matched 88 km away; it is now flagged "à vérifier" because of its low score.
    - "Saint-Cyr" went to a homonym 190 km away.
    - A fictional "ZA du Bois Ribert, Monts" first matched the ZA of another village (Thilouze). The sample now uses a real street.

    That argues for a visible check step.
- **Free routing.**
  - The OSRM demo server works (CORS OK) but has no SLA and is for demos only.
  - OpenRouteService: free key, quotas of roughly 2,000 directions / 500 matrix requests per day.
  - Self-hosted OSRM: free but needs a server.
- **Fit with each prototype:**
  - **A (live grid):** many small, frequent calls. Fine with BAN; a problem with a paid API or public OSRM. It would need a "compute" button instead of computing as you type.
  - **B:** low volume, so any source works.
  - **C:** batch calls. It can use one route matrix per site (N homes × 1 site), which is the cheapest option with Google. The old API Adresse had a CSV bulk endpoint; *whether geopf offers one was not verified*.
  - **D:** also needs tiles. The prototype uses OSM community tiles, which is fine for a prototype. Production would use MapTiler, Stadia or IGN WMTS. With OSRM or Google you could draw the real route.
- **Air distance** is always computed locally (haversine), at zero cost.

## Old macro features (.xlsm, VBA read)

| Function | What it did | Status in prototypes |
|---|---|---|
| `gRoadDist` | Google Distance Matrix (driving, region=fr) | ✅ road km + duration |
| `gLocation` | Google geocode → "lat;lon" | ✅ matched address + coordinates (inspector / check step) |
| `gOrthoDist` | Haversine between 2 coordinates | ✅ air km |
| `gCountry`, `gCapital` | Google Places "Capital of …" | ❌ not done (international, needs Google) |
| `gPlaneDist` | Haversine **capital to capital** (not address to address) | ❌ to be discussed: today "air" means address to address |
| `gBoatDist` | CERDI sea-distance table between capital ports (hidden sheet) | ❌ not done (static table could be embedded) |
| `TranslateEng`, `StripAccent` | helpers | not needed |

The macro's own "known problems" (CEDEX, cost per request, recalculation when a row is inserted) are handled as follows:

- CEDEX: stripped, with a warning.
- Cost per request: deduplication cache.
- Recalculation on row insert: results are stored, never recomputed implicitly (except in A).

## Verified

In headless Chromium (Playwright):

- **A:**
  - Excel paste: 3 rows → 17 rows, still there after reload.
  - A first row of city names only ("Tours ⇥ Monts") is not taken for a header.
  - A single-column paste is not split on commas.
  - JSON export → clear → restore works.
  - XLSX download works.
- **B:** add to the journal, still there after reload.
- **C:** the full wizard, still there after reload. CSV and XLSX were opened and checked: `;`, BOM, decimal comma; XLSX has numeric cells and a TOTAL row.
- **D:** paste, still there after reload, XLSX.
- **Real mode:** A ran on BAN + OSRM (`a3-live.jpg`).
- `astro check` and `build`: 0 errors.

Design: frontend-design and a quick critique pass were done, but no full /polish pass. The critique fixes are in: D's site colours no longer reuse the road/air colours, the toast no longer covers the totals, and A's status chip copy is clearer.

## Recommendation

Use **C (wizard) as the main flow**, borrowing two pieces from the others:

- A's editable grid as the results view, so rows can be fixed or added after the fact.
- D's map as a "Carte" tab on the results, to spot outliers.

Why C:

- The real job is bulk commute data.
- The biggest risk is a wrong geocode silently producing wrong km (the live test showed exactly that).
- C is the only prototype that makes checking the addresses a step you can't skip, and it batches calls in a way that keeps a Google bill small.

B is worth keeping as a small "quick calculation" entry point on the home page.

## Inspiration (Mobbin)

- Column mapping:
  - Snowflake "Load data" with a status column: https://mobbin.com/screens/311a5418-1a4c-4ceb-9fe7-c302350be911
  - Unify map fields + step rail: https://mobbin.com/screens/1bead55e-604f-489b-a039-5315df0678c5
  - folk mapping: https://mobbin.com/screens/981b085d-94be-4559-bbc8-44e41df6ca87
- Grid with "run all" + history: Jasper Grid, https://mobbin.com/screens/5dfec9a9-3599-4a07-9d38-68dd86c7adf4
- Totals row in a sheet: Canva Sheets, https://mobbin.com/screens/c49644df-aaf1-4a8a-b796-8ae7f0b991b1
- Start/stop distance panel + map: Expensify "Track distance", https://mobbin.com/screens/4bd8375c-5526-4d9d-ad8b-050f7418d539

## Open questions

- Is the old coefficient-by-band feature still needed?
- One-way or round-trip km? Annualised (× working days)?
- International addresses needed (would push towards Google)?
- Who pays for / owns a Google key, if Google is used?
- Should "plane" mean capital-to-capital, as in the old macro, or address to address?
- Is sea distance (`gBoatDist`) really needed?
- Typical file size: 50 rows or 5,000?
