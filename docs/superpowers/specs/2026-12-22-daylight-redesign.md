# Apartment Hunter: daylight redesign

Date: 2026-12-22. Builds on `2026-09-25-apartment-hunter-design.md`. Its safety rules (bot protection, one load per site, minimum pauses, no login, no stealth) stay exactly as they are.

## The one question

Out of hundreds of listings, which five should I go and see this week, and why those?

Everything on the first screen answers it. Five homes, large, numbered, tied to their buildings on a model of the real city. For each: the rent, where it is, what puts it there, and what it gives up. All else (limits, the full list, comparison, settings) opens when wanted.

"Five to see" are the best-ranked homes with at most one per building. **Keep** puts a home in the viewing plan. **Pass** removes it and the next one takes its place.

## Where the work happens

- **Python** gets and keeps the data: Chrome, the two readers, the photo and word models, SQLite, settings, a loopback server.
- **The page** thinks: rank, sun, travel, fair rent, what-ifs, plan. Plain ES modules in `apartment_hunter/static/js`, no build step, no third-party script, no map service. The same modules run the live tool, the demo and the offline tests (`node --test tests/js`, also run by `uv run pytest`).

Ranking therefore lives in one place, `rank.js`; the old Python ranking and `/api/rank` are gone.

## Open data that ships with the tool

| File in `static/data` | Made by | From |
| --- | --- | --- |
| `city.bin.gz` | `scripts/build_city.py` | NYC Building Footprints (outline, height, ground level, year), OpenStreetMap tower parts, NYC borough shorelines and parks, NYC street centre lines, PLUTO (floors, addresses) |
| `transit.json` | `scripts/build_transit.py` | MTA subway timetable (GTFS) |

## Sun

For a home: its building, its outside walls (up to four sides; walls that touch a neighbour do not count), and its floor. From the middle of each side, at window height, the tool finds how high the surrounding buildings rise in every direction, then walks the sun across the sky for every month. The result is hours of direct sun per day on that side.

Which side a flat faces is rarely stated. When the listing's text says it ("south-facing") the tool uses it. When the renter knows, one click sets it. Otherwise the tool shows the range over the sides and ranks on the average. An unknown floor is treated the same way: low, middle and high.

## Criteria

The 14 old ones, plus three computed ones:

| Id | Group | Score 0 to 1 |
| --- | --- | --- |
| `sunlight` | light | direct sun, hours a day over the year: 0 h = 0, 6 h or more = 1 |
| `travel` | location | minutes to the renter's places, average: 10 = 1, 50 = 0; unknown (null) without places |
| `value` | cost | rent against similar homes: 15% under = 1, same = 0.5, 15% over = 0 |

Five groups, each with one dial; a dial opens into its criteria:

| Group | Label | Criteria |
| --- | --- | --- |
| `cost` | Cost | price, value, deal |
| `location` | Location | neighborhood, subway, lines, travel |
| `light` | Light | sunlight, light, windows, views, floor |
| `space` | Space | size, bedrooms, space |
| `ready` | Move-in ready | renovation, move_in |

An unknown value counts as 0.5. The score is the weighted mean, as before.

## Look: daylight

An architect's white model of New York in real sun. Two families of colour and no others: **sun** (gold; a chosen home, a strength, direct sun) and **shade** (blues; what is given up, no sun, everything quiet). Text is a deep blue ink. Nothing decorative is gold.

Words in the interface are plain and few. No taglines, no explanations on the page: a caveat goes in a tooltip.

## Demo

`uv run hunt --demo`, or one click on the first screen. Invented homes on real streets, no house numbers, photographs from Unsplash with credit. The page says "Invented homes" the whole time. No keys, no Chrome, no server work: `static/` plus `demo/` can be hosted as it is (`uv run hunt --export-demo FOLDER`).
