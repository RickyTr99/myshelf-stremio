# MyShelf

Self-hosted **catalog addon** for [Stremio](https://www.stremio.com) and Nuvio:
compose your home with rows from TMDB, Trakt, MDBList and AniList, merged rows, daily rotation and collections.
One container, SQLite, no other services. Free software (AGPL-3.0-or-later), **bring your own API keys**.

> Status: early. Catalogs, profiles, collections and details pages work and can be edited from the web editor.

## Features

- **Rows from many sources**: TMDB (trending, popular, any `discover` query with rolling dates like `$today-90d`),
  Trakt (most watched, trending, anticipated…), MDBList lists, anime with a new episode this week (AniList),
  top 10 of streaming services, catalogs of other Stremio addons.
- **Merged rows**: several catalogs in one row, interleaved or one after the other.
- **Daily or weekly shuffle**: static lists feel new every day.
- **Never an empty home**: every catalog keeps its last good response and serves it when a source is down.
- **~250 predefined catalogs** for collections: genres, studios, franchises, streaming services, TV networks.
  They are hidden from the home and reachable from Nuvio collections.
- **Web editor** at the server's address, with a setup wizard on first start (account, TMDB key, first profile:
  starter rows, empty or imported), username and password login, English and Italian, light and dark theme:
  - **Home**: rows with a live poster preview, how many titles and when each was last refreshed, problems, a
    "refresh now" button; add from any source with a live preview (TMDB discover with a guided form: genres to
    include or exclude, release period with rolling dates, rating, language, streaming services), edit, reorder by
    dragging, show or hide, delete. Hidden catalogs show which collection folders use them.
  - **Collections** for Nuvio (collections and folders, their catalogs, tile shape, cover), with a warning when Nuvio's
    copy is out of date.
  - **Details**: any title's details page as the client gets it, found by name or ID, with every episode's ID.
  - **Status**: first-run checklist, whether a client is using the profile, each source's health and API quota,
    rows whose last refresh failed.
  - **Install**: links, QR code, step-by-step guide for Nuvio and Stremio. **Settings**: profile, details pages,
    API keys (checked with the service before saving), new profiles (empty or imported from a file), deleting a
    profile.
- **Collection covers**: folders without an image get one drawn by MyShelf: a backdrop from their catalogs with the
  studio/network logo or the folder title, 16:9 or square like the tile.
- **Profiles**: one profile = one home, each with its own secret install URL.
- **Import** of a profile exported from Xperience: rows, merged rows and collections are translated into MyShelf's own format and catalog IDs.
- **Details pages** (`meta`): movies and series from TMDB in the profile's language (English where a translation is
  missing): every episode with title, plot and thumbnail, cast with photos, trailers, age rating, season posters,
  IMDb rating (with an MDBList key; TMDB's otherwise).
  **Anime** episodes get the Kitsu IDs stream addons expect (`kitsu:<entry>:<episode>`): one-entry shows like
  Dragon Ball Z or One Piece are numbered across seasons (titles show the absolute number), split shows like
  Attack on Titan point each part to its own entry. Episodes can come from TVDB instead (per profile, with a TVDB
  key; TMDB when TVDB fails; thumbnails always from TMDB). When IMDb splits a show's episodes into different seasons
  (e.g. TMDB's season 1 is two seasons on IMDb), the seasons stay as shown but episode IDs follow IMDb's numbering,
  the one stream addons use; it is read from IMDb's non-commercial datasets (downloaded daily, ~150 MB on disk). Types `movie`, `series` and `anime`; IDs `tt…`, `tmdb:…`, `kitsu:…`, `mal:…`, `anilist:…` and `anidb:…` (also those left in a client's
  history by other addons). Can be switched off per profile (Settings): the client then uses its other addons.
- Localized titles, posters and logos (TMDB), catalog names in English and Italian.

## Quick start (Docker)

```sh
git clone https://github.com/RickyTr99/myshelf-stremio.git myshelf && cd myshelf
cp .env.example .env          # optional: BASE_URL behind a reverse proxy, API keys
docker compose up -d --build  # or `docker compose pull && docker compose up -d` for the published image
```

The image is also published as `ghcr.io/rickytr99/myshelf-stremio` (`latest`, or a version such as `0.1`), for
amd64 and arm64.

Open `http://<server>:7000/`: on first start a short wizard creates the editor's account (username and password,
stored hashed in the database), asks for the TMDB key and creates a first profile (starter rows, empty, or imported
from a file). The wizard asks for a one-time setup code, printed in the log (`docker compose logs myshelf`) or by
`docker compose exec myshelf node dist/cli.js setup-code`: nobody else reaching the server first can claim it.
Forgot the password? `docker compose exec myshelf node dist/cli.js reset-login` (it prints a new setup code) and open
the editor again.
The **Status** page lists what is left to do.
Install the `…/manifest.json` URL shown in **Install** in Stremio or Nuvio. Behind a reverse proxy, set `BASE_URL` so the
printed links use your domain (clients need HTTPS, except on localhost). Client addresses (for the login lockout) and
the original scheme and host are taken from `X-Forwarded-*` headers only when they come from a private network,
where a proxy usually sits; set `TRUST_PROXY` if yours is elsewhere (see `.env.example`).

Keys (TMDB required; Trakt, MDBList and TVDB optional), profiles and the account can be changed later in
**Settings**. Keys are stored in the
database and managed from the editor; keys written in `.env` are copied there at startup (again only when their
`.env` value changes), so they can be replaced or deleted from the editor too.

The editor saves to the database and writes the profile's file in `data/profiles/` too (with its secret token), so a
restart keeps the changes and the files alone are a backup of every profile and its install address. Profiles can also be dropped there as JSON files (see `examples/profile.json`).

For Nuvio collections: download `…/<token>/collections.json` (same URL as the manifest, different file) and import it
in Nuvio. Nuvio keeps its own copy: import it again after changing the collections (the editor says when it is out of
date).

## Profiles

A profile is a JSON file in `data/profiles/` (loaded at startup; the file name becomes the profile slug), or imported
with the CLI:

```sh
docker compose exec myshelf node dist/cli.js import /data/my-export.json --slug home
docker compose exec myshelf node dist/cli.js list            # install URLs
docker compose exec myshelf node dist/cli.js catalogs home   # what is served, what is disabled and why
docker compose exec myshelf node dist/cli.js token home --new  # new secret URL (reinstall the addon)
```

The token is generated once and kept in the database; to pin it, add `"token": "…"` (16+ characters) to the file.

### Format

```jsonc
{
  "name": "Home",
  "language": "en-US",          // TMDB language for titles, descriptions, posters
  "region": "US",               // country for watch providers and release dates
  "catalogs": [                 // home rows, in order
    { "id": "tmdb_trending_movies", "type": "movie", "name": "Trending", "source": { "kind": "builtin" } },
    { "id": "my_row", "type": "series", "name": "…", "home": false, "shuffle": "daily", "hideUnreleased": true,
      "posterShape": "landscape", "source": { … } }
  ],
  "collections": [ … ],         // Nuvio collections (catalogSources by catalogId; the addonId is filled in)
  "search": { "enabled": true, "anime": true }
}
```

`"dedupe": true` on a home row leaves out the titles already among the first 20 of the home rows above it (same
type, in profile order). Left-out titles are dropped before they are looked up on TMDB, and the source is read just
far enough to fill the page. Clients that let users reorder rows (Nuvio) follow the profile order only when the rows
were never reordered there, or with "Follow addons order".

| `source.kind` | Fields | Notes |
|---|---|---|
| `builtin` | — | resolved from the catalog `id`, see below |
| `tmdb` | `path`, `params`, `maxItems` | any TMDB list endpoint (`/discover/movie`, `/trending/tv/week`, `/movie/now_playing`…). Values may use `$today`, `$today-30d`, `$today+1w`, `$today-6m`, `$region` |
| `tmdb_collections` | `ids` | TMDB collections (franchises) merged by release date |
| `trakt` | `path` | e.g. `/movies/watched/weekly`; needs `TRAKT_CLIENT_ID` |
| `mdblist` | `listId` | needs `MDBLIST_API_KEY` |
| `anime_airing` | `days` | anime with an episode aired in the last N days |
| `chart` | `service`, `region` | top 10 of a service (see below) |
| `addon` | `url`, `catalog`, `maxItems` | a catalog of another Stremio addon: its `manifest.json` URL and the catalog ID; titles with IMDb (`tt…`) or TMDB (`tmdb:…`) IDs, enriched by MyShelf |
| `merged` | `members`, `strategy` | `interleave` (default) or `sequential`; members are catalog IDs |

Predefined IDs, `<family>_<key>[_<variant>]_<type>` (`<type>` is `movies` or `series`):

| ID | Example |
|---|---|
| `genre_<genre>[_latest\|_toprated]_<type>` | `genre_scifi_toprated_movies` |
| `studio_<studio>[_latest\|_toprated]_<type>` | `studio_a24_movies`, `studio_hbo_series` |
| `franchise_<mcu\|dceu\|dcu\|spiderman\|xmen\|avengers\|batman\|superman>_<type>` | `franchise_mcu_movies` |
| `network_<natgeo\|discovery\|history\|pbs\|hbo\|bbc>[_latest\|_toprated]_series` | `network_pbs_series` |
| `service_<service>[_latest\|_toprated\|_originals\|_top50]_<type>` | `service_netflix_latest_movies` |
| `chart_<service>_<type>` (top 10, see below) | `chart_netflix_series` |
| `tmdb_<popular\|trending\|now_playing\|upcoming\|airing_today\|on_the_air\|top_rated\|new_digital\|all>_<type>` | `tmdb_trending_series` |
| `trakt_<most_watched\|most_played\|trending\|popular\|anticipated>_<type>` | `trakt_anticipated_movies` |
| `mdblist_<listId>_<type>`, `anime_airing_series` | `mdblist_2477_movies` |

The full list of genres, studios and services is in `src/catalogs/registry.ts` and `src/catalogs/services.ts`.

### Streaming charts

Real per-country charts have no free source whose terms allow automated use, so the "top 10" is approximated with
TMDB: titles trending on TMDB this week that the service offers by subscription in your region, in trending order,
filled up with the service's most popular recent titles (Japanese anime, kids and talk shows left out, except on
anime services) when there are fewer than ten. If another addon you use serves real charts, a row with the `addon`
source can read them instead: keep the row ID (e.g. `chart_netflix_movies`) and change its source, so merged rows
and collections keep working.

## Configuration

| Variable | Default | |
|---|---|---|
| `TMDB_TOKEN` / `TMDB_API_KEY` | — | **required** (or set in the editor) |
| `TRAKT_CLIENT_ID` | — | enables Trakt rows (or set in the editor) |
| `MDBLIST_API_KEY` | — | enables MDBList rows and IMDb ratings on details pages (or set in the editor) |
| `TVDB_API_KEY` | — | lets profiles take series episodes from TVDB (or set in the editor) |
| `BASE_URL` | — | public URL, used in printed links |
| `PORT` / `LISTEN_HOST` | `7000` / `0.0.0.0` | |
| `DATA_DIR` | `data` (`/data` in Docker) | SQLite database and profile files |
| `PAGE_SIZE` | `50` | items per catalog page |
| `CATALOG_TTL` | `10800` | seconds a catalog stays fresh (served stale up to 4× while refreshing) |
| `WARMUP` | `1` | refresh home rows in the background; `0` = only when a client asks (e.g. a standby copy) |

## Development

Node 22.18+ runs the TypeScript sources directly.

```sh
npm install --include=dev
npm run dev        # server on :7000 with .env
npm test
npm run build      # dist/ for production

npm run dev:web    # editor on Vite's dev server, API proxied to :7000 (set MYSHELF_URL to change it)
npm run build:web  # web/dist, served by the server at /
```

The editor (`web/`) is React + Vite + Tailwind, with its own `package.json`; texts are in `web/src/locales/`.

## Credits and license

AGPL-3.0-or-later, see `LICENSE` and `NOTICE`.
This product uses the TMDB API but is not endorsed or certified by TMDB. Watch-provider data on TMDB comes from
JustWatch. Episode metadata can be provided by [TheTVDB](https://thetvdb.com) (with your own key). IMDb episode
numbering from [IMDb's non-commercial datasets](https://developer.imdb.com/non-commercial-datasets/) (personal and
non-commercial use). TMDB and IMDb data are for non-commercial use; cached TMDB data is kept at most six months.
Anime ID mappings from [ARM](https://arm.haglund.dev) and [Fribb's anime-lists](https://github.com/Fribb/anime-lists)
(downloaded daily by each installation), episode counts from [Kitsu](https://kitsu.io),
IMDb episode numbering from Stremio's public Cinemeta service. Not affiliated with Stremio, Nuvio or Xperience.
