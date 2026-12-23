# Apartment Hunter

StreetEasy and Zillow in one search, with the best apartments for you first, and why.

![One sentence turned into filters, how many homes each one leaves, and the three best on a sunlit model of New York](docs/screenshot.png)

**[Open it in your browser](https://apartment-hunter-iota.vercel.app)**

## Find your homes

1. Open the website on a computer, press **Add to Chrome** and follow the three pictures. Edge, Brave and Arc work too.
2. Say what you want in one sentence, such as "One bedroom under $4,500, 3 hours of sun, 25 minutes to Union Square, fair rent", and press **Search**.

The extension opens one search page of each site in a tab, reads the homes that page was sent, closes it and comes back. Hundreds of homes are then ranked at once, with their sunlight, trips and fair rent. If a site asks whether you are human, you answer it in that tab and the search goes on.

Your homes stay in your browser. There is no account and no server behind the page. The extension runs only when you press Search, and it can read only the two listing sites and the website itself.

In Safari, in Firefox and on a phone you can look at the example, or add apartments yourself: paste a listing's page, its link or its address.

## Run it on your computer instead

The same page also runs with a tool on your own computer. It adds photo checks and a deeper look at one listing. To look around first:

```bash
uv sync
uv run hunt --demo
```

This opens the same page as the website, with 172 invented homes in real buildings. It needs no keys and no Chrome connection, and it contacts no listing site. For real homes:

```bash
uv run hunt
```

The page opens at http://127.0.0.1:8777. Set your rent and bedrooms, say where you work, and click **Search**. Chrome asks "Allow remote debugging?" the first time: click **Allow**. It asks again only when the connection restarts. If your Chrome cannot be reached, put `CHROME_MODE=dedicated` in `.env` to use a separate Chrome window. The tool loads one StreetEasy page and one Zillow page in background tabs of its own and never attaches to yours. The homes stay on your computer, in `~/.apartment-hunter`.

Searching, your own words, ranking, sunlight, trips, fair rent and the visiting plan need **no key**. Two features use paid models and need two keys in a file named `.env` (copy `.env.example`):

| Feature | Keys |
| --- | --- |
| Photo checks (views, light, windows, renovation, space) | `TYPESAFE_API_KEY` for Jev and `VISION_API_KEY` or `TEXT_MODEL_API_KEY` (OpenRouter) |
| Your own words read by a model, which also takes wishes without a number | `TYPESAFE_API_KEY` and `TEXT_MODEL_API_KEY` |

`uv run hunt --check` tests the keys, Jev and the Chrome connection.

## What you can do

- **Top 5.** The five best homes, one per building, each with its good sides and its weak ones. Save one and it joins your visits. Pass on one and the next takes its place.
- **What matters.** Five sliders: cost, location, light, space, move-in ready. Open one for its parts. Everything ranks again at once, without loading a page. Or pick a preset.
- **Widen search.** How many more homes one relaxed limit would bring, such as $500 more or studios too.
- **Real sunlight.** The city is drawn from its real building footprints and heights. Each home shows its hours of direct sun for every month, with the shadows of the buildings around it, and what the window sees. When a listing does not say which way the home faces, you see the range, and you can choose the side.
- **Trips.** Door to door by subway to up to three places you go to, with the route on the map. Addresses are looked up on your computer and sent nowhere.
- **Fair rent.** The rent beside similar homes found in the same searches, the rent with free months counted in, and the cash to move in.
- **New and cheaper.** What appeared, and what changed its rent, since the last search.
- **Visits.** An order for the visits with subway times, and the hours when the sun comes in. Copy it, or save it to your calendar.
- **Limits.** Rent, bedrooms, bathrooms, size, dates, walk to the subway, trip time, must-haves, sites, and a map where you paint the neighborhoods you love, like or rule out. A first search on the website starts from half your highest rent up to it, the bedrooms that rent usually buys, and central Manhattan and Brooklyn; change any of it.
- **In your own words.** "Chelsea or West Village, under $6,500, 3 hours of sun, 25 minutes to Union Square, fair rent." The page reads the sentence itself, as you type: what it understood lights up and becomes a filter. Nothing is sent anywhere.
- **Sun, trip and rent on the city.** Color every home by its hours of sun, its trip or its rent beside similar homes, see how they spread, and set the limit on the same scale.
- **All homes, side by side.** The whole list in tiers, and up to three homes compared line by line.
- **Photo check and deep look.** A vision model describes the photos and Jev judges them. A deep look also opens the listing's own page and reads its description and amenities.

## Safety rules

StreetEasy and Zillow check for bots. In a Chrome tab under automation, the first page load passes and later loads can show a "Press & Hold" human check. The tool and the browser extension follow the same rules:

- It never solves or hides from a human check. When one appears, it brings that tab to the front and waits up to 5 minutes for you. If you do not complete it, the tool skips that site and keeps the other results.
- It sends no requests of its own to StreetEasy or Zillow. It reads the data that a normal page load already contains, plus the responses to the page's own requests.
- Identical successful search pages are cached for 10 minutes, including across server restarts. Reusing cached pages does not refresh listing timestamps or overwrite newer captures.
- A human check, even when completed, pauses further loads on that site for at least 15 minutes. A 403/429 on the main document or a captured listing response also starts this cooldown; a longer `Retry-After` is honored. The tool can finish reading the current page after you complete its check, but does not automatically retry later. Search and Deep look both obey the persisted cooldown.
- It loads one page per site per search by default, and it waits at least 20 seconds between page loads on one site. You can allow up to 3 loads per site (price bands) in the page's settings.
- It never logs in, and it never searches in the background. A search runs only when you click Search.
- Photos come from the public photo CDN, which has no human check.

These safeguards reduce repeat traffic; they cannot guarantee that a site will not challenge or flag a browser. For a future public tool, see the [alternative source assessment](docs/research/2026-09-25-listing-sources.md): RentCast is a structured-data pilot candidate, while REBNY RLS needs licensing and is a stronger full-product route to investigate. Neither has been added or queried.

## How it decides

Python gets and keeps the data. The page does the thinking, in plain JavaScript modules without a build step, so the tool, the demo and the tests run the same code.

| Pass | Data | Criteria |
| --- | --- | --- |
| Search | StreetEasy: 14 full listings from the page plus up to 500 from the page's own map request. Zillow: 41 results from the page (most are buildings with "from" prices), plus map results if the page loads them. | rent, rent against similar homes, free months, neighborhood, walk to the subway, subway lines, trips, sunlight, floor, size, bedrooms, move-in date |
| Photo check | Up to 6 photos per listing | views, natural light, window size, renovation, spacious feel |

Every score runs from 0 to 1, and an unknown value counts as 0.5. The total is the mean weighted by your sliders. Of the homes that pass your limits, the top 10 percent are the best matches, then the next 20 and the next 30 percent.

**Sunlight** counts clear-sky hours when the sun is more than 3 degrees up and no building stands in the way of the window. Trees, balconies and clouds are not counted. **Trips** use the scheduled daytime times between stations, half the usual wait, the walk at each end and changes. They do not know about delays. **Similar homes** have the same number of bedrooms and are near in place and size. With too few of them the page says so and gives no number.

**Photos.** By default the vision model (`google/gemini-3.8-flash`) describes what the photos show, and Jev turns the description into calibrated scores. With `TYPESAFE_IMAGES=1` or `VISION_MODEL=jev`, the photos go directly to Jev 1.14 or later. Jev also judges whether the photos show the actual unit; when that is unlikely, or the listing is a whole building, they count less.

**In your own words.** A small text model proposes changes to supported settings and quotes your sentence for each. Jev checks them. Unknown fields, invalid values, invented quotes and unclear changes are rejected or shown as notes. The models cannot edit the safety settings.

## What it cannot do

- One page load returns up to about 500 StreetEasy listings and about 41 to 500 Zillow results. Narrower limits, or more page loads in the settings, show more.
- The city model covers Manhattan and the near side of Brooklyn and Queens. Homes outside it have no sunlight figure.
- Most StreetEasy map listings have one photo until you run a deep look.
- A Zillow building is one entry per number of bedrooms, with a "from" rent.
- The readers for the listings' own pages were not tested on live pages. If a deep look finds no description, the listing keeps its search data.
- Zillow's search cannot filter a doorman or laundry in the building, and it rarely states a move-in date. Such homes show "Not confirmed".

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `CHROME_MODE` | `user` | `user`: your Chrome (asks you to Allow). `dedicated`: a separate Chrome profile in `~/.apartment-hunter/chrome`, with no Allow popup. |
| `VISION_MODEL` | `google/gemini-3.8-flash` | Any OpenRouter model with image input (or `jev` for direct Jev 1.14+ image scoring) |
| `TYPESAFE_IMAGES` | `0` | Set `1` to send listing photos directly to TypeSafe Jev 1.14+ (`assets` + `TypeSafe-Danger-Zone-Images: true`) |
| `TYPESAFE_MODEL` | `jev-latest` | Jev model |
| `TEXT_MODEL` | `inception/mercury-2.5` | Small text helper for search edits |
| `TEXT_MODEL_BASE_URL` | `https://openrouter.ai/api/v1` | OpenAI-compatible text endpoint |
| `TEXT_MODEL_REASONING` | `none` | Disable text-helper reasoning; any other value uses the helper’s low-reasoning mode |
| `HUNTER_PORT` | `8777` | Local port |
| `HUNTER_HOME` | `~/.apartment-hunter` | Database and photo cache |

The gentler-search settings (pages per site, pauses, the wait at a human check) are in the page's settings.

## The website

```bash
uv run hunt --export-demo site --site homes.example.com
```

This writes the website as static files that any web host can serve, with its browser extension as a zip file. `--site` is the host name the website will have: the extension talks to that page and no other. The files hold only invented homes and open data. Vercel builds the same files after each push, as [vercel.json](vercel.json) says. To host your own, import a fork of this repo in Vercel: it needs no settings and no keys.

## Development

Never commit pages captured from StreetEasy or Zillow: both sites forbid scraping and redistributing their
pages, and the pages carry visitor ids and third-party keys. The test fixtures are synthetic pages in the sites'
formats, written by `scripts/build_sample_fixtures.py`; the fixture hygiene test fails on anything else.

```bash
uv run ruff check .
uv run pytest
node --check apartment_hunter/static/app.js
uv run python scripts/browser_check.py
node scripts/extension_check.mjs
```

`uv run pytest` also runs the page's own tests (`node --test tests/js/*.test.mjs`) when Node.js is installed. Tests are offline. `scripts/browser_check.py` checks the Chrome capture and the human-check wait against local pages only. `scripts/extension_check.mjs` takes the website and its extension through whole searches in a real Chrome, against pretend listing sites on this computer. `scripts/fake_sites_server.py` runs the real server with a fake Chrome on port 8778, so you can try a whole search and the human-check banner without contacting listing sites or paid models.

| File | Job |
| --- | --- |
| [chrome.py](apartment_hunter/chrome.py) | Owned background tab, passive capture, human-check wait |
| [sources/streeteasy.py](apartment_hunter/sources/streeteasy.py) | StreetEasy URLs and readers |
| [sources/zillow.py](apartment_hunter/sources/zillow.py) | Zillow URLs and readers |
| [enrich.py](apartment_hunter/enrich.py) | Subway, neighborhood, floor, size estimate |
| [criteria.py](apartment_hunter/criteria.py) | Criteria, limits, and safety schema |
| [vision.py](apartment_hunter/vision.py) | Photo observations |
| [jev.py](apartment_hunter/jev.py) | Jev questions and answer checks |
| [preferences.py](apartment_hunter/preferences.py) | Search in your own words: proposals and checks |
| [pipeline.py](apartment_hunter/pipeline.py) | Search, inspect, and deep look jobs |
| [server.py](apartment_hunter/server.py) | Local HTTP API and the `hunt` command |
| [demo.py](apartment_hunter/demo.py) | The demo and the website |
| [static/js/](apartment_hunter/static/js) | Ranking, reasons, sun, trips, fair rent, plan, the drawn city |
| [static/js/paste.js](apartment_hunter/static/js/paste.js) | Reading a pasted listing |
| [static/js/backend-own.js](apartment_hunter/static/js/backend-own.js) | A visitor's own homes, kept in the browser |
| [extension/](apartment_hunter/extension) | The browser extension: opens the search pages, reads them, keeps the pauses |
| [static/js/sources/](apartment_hunter/static/js/sources), [found.js](apartment_hunter/static/js/found.js) | The readers for both sites and the joining of homes, as in Python; a test compares the two |
| [static/js/ui/](apartment_hunter/static/js/ui) | The page |

| Script | Rebuilds |
| --- | --- |
| [build_city.py](scripts/build_city.py) | Buildings, streets, addresses and neighborhood shapes |
| [build_transit.py](scripts/build_transit.py) | The subway network |
| [build_data.py](scripts/build_data.py) | Stations and area names |
| [build_demo.mjs](scripts/build_demo.mjs) | The invented homes |

## Data and credits

- Building footprints and heights, lots, streets, parks and borough shapes: NYC Open Data and NYC Department of City Planning (PLUTO).
- Parts of tall buildings: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, Open Database License.
- Subway stations and schedule: Metropolitan Transportation Authority.
- Neighborhood names and boundaries: StreetEasy's own area list.
- Demo photographs: Unsplash. Each photographer is named in [photos.json](apartment_hunter/static/demo/photos/photos.json) and in the page's settings.
- Fonts: Jost and Atkinson Hyperlegible Next, SIL Open Font License.
