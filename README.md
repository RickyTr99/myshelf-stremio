<p align="center">
  <img src=".github/banner.png" alt="MyShelf" width="640">
</p>

MyShelf is a self-hosted catalog addon for [Stremio](https://www.stremio.com) and Nuvio. You build your home in a web
editor, with rows from TMDB, Trakt, MDBList, AniList and other addons, and with collections for Nuvio. It also
provides the details pages. Everything runs in one container, with your own API keys.

<p align="center">
  <img src=".github/screenshots/home-v2.webp" alt="Home: collections and rows in one list, with a live preview" width="100%">
</p>

## Features

- **Rows from many sources:** TMDB (trending, popular, any `discover` query with rolling dates), Trakt, MDBList
  lists, anime airing this week (AniList), top 10 of streaming services, catalogs of other Stremio addons, and
  hand-picked lists of titles.
- **Web editor:** add, edit, reorder and hide rows with a live preview; every save is kept in the version history
  and can be restored. TMDB queries can be built with a guided
  form (genres, period, rating, language, streaming services).
- **Merged rows and shuffle:** several catalogs in one row; static lists reshuffled every day or week; no duplicates
  across rows if you want.
- **Send to Nuvio:** link one or more Nuvio accounts and send the addon, the collections and the home order to the
  Nuvio profiles you choose, all at once. Other addons and collections made in Nuvio are left alone.
- **Collections for Nuvio:** collections and folders, from about 250 ready-made catalogs (genres, studios,
  franchises, services, networks), with covers drawn by MyShelf from a backdrop and the studio's logo. Rows and
  collections are ordered together in one home list.
- **Details pages:** movies and series in your language, with episodes, cast, trailers and IMDb rating. Anime get the
  Kitsu IDs stream addons expect, and episode IDs follow IMDb's numbering when it splits seasons differently.
- **Search:** results ranked by how well the title matches, with films of an actor or director when you type a
  name, a year ("Dune 2021"), IMDb IDs and links, and anime (films and series) in a row of their own.
- **Never an empty home:** every row keeps its last good answer and serves it when a source is down.
- **AI assistant (optional):** connect Claude over MCP and ask in chat for new rows, a collection or a whole new
  home; every change can be undone from the version history.
- **Profiles:** one profile is one home, each with its own private install address. Profiles exported from
  Xperience can be imported.

## Screenshots

<p align="center">
  <img src=".github/screenshots/install-v2.webp" alt="Send to Nuvio: profiles of two linked accounts, sending in progress" width="80%">
</p>
<p align="center">
  <img src=".github/screenshots/collections.webp" alt="A collection: folders with drawn covers" width="49%">
  <img src=".github/screenshots/editor.webp" alt="Row editor: a TMDB query built with the guided form" width="49%">
</p>
<p align="center">
  <img src=".github/screenshots/search.webp" alt="Search: results in rows, as in the client" width="49%">
  <img src=".github/screenshots/details.webp" alt="Details: a series as the client gets it" width="49%">
</p>
<p align="center">
  <img src=".github/screenshots/status.webp" alt="Status: clients, sources, quotas and rows to check" width="49%">
  <img src=".github/screenshots/ai.webp" alt="Settings → AI: MCP address, connected clients and personal tokens" width="49%">
</p>

## Installation

You need Docker and a [TMDB API key](https://www.themoviedb.org/settings/api) (free). Trakt, MDBList and TVDB keys
are optional and enable more rows. The image is published on GitHub Container Registry as
`ghcr.io/rickytr99/myshelf-stremio`, for amd64 and arm64.

### Docker Compose (recommended)

Create a folder with this `docker-compose.yml`:

```yaml
services:
  myshelf:
    image: ghcr.io/rickytr99/myshelf-stremio:latest
    container_name: myshelf
    restart: unless-stopped
    ports:
      - "7000:7000"
    volumes:
      - ./data:/data
    environment:
      # Public address, used in the install links (behind a reverse proxy)
      # BASE_URL: https://myshelf.example.com
```

```sh
mkdir data        # the container runs as UID 1000: on another user, `sudo chown 1000:1000 data`
docker compose up -d
docker compose logs myshelf   # shows the setup code
```

The repository's [`docker-compose.yml`](docker-compose.yml) is the same, reads its variables from `.env` (copy
[`.env.example`](.env.example)) and can also build the image from source with `docker compose up -d --build`.

### Docker

```sh
mkdir data
docker run -d --name myshelf --restart unless-stopped -p 7000:7000 -v "$PWD/data:/data" \
  ghcr.io/rickytr99/myshelf-stremio:latest
```

### From source

Node 22.18 or later.

```sh
git clone https://github.com/RickyTr99/myshelf-stremio.git myshelf && cd myshelf
npm install --include=dev
npm run build && npm run build:web
npm start
```

### First start

Open `http://<server>:7000/`. A short wizard asks for the setup code (from the log, or
`docker compose exec myshelf node dist/cli.js setup-code`), creates the editor's account, takes the TMDB key and
creates a first profile: ready-made rows, empty, or imported from a file. Then **Install** shows the address to add
in Stremio or Nuvio, with a QR code and a guide.

- **Clients need HTTPS** (except on localhost): put MyShelf behind a reverse proxy and set `BASE_URL`.
- **Nuvio:** link one or more Nuvio accounts (Install, or Settings → Nuvio), then **Send to Nuvio** adds the addon, the
  collections and the home order (rows and collections) to the Nuvio profiles you choose, through Nuvio's public sync
  API. Other addons and collections made in Nuvio are left alone. Without an account: import `…/collections.json`
  (the install address, different file) in Nuvio, again after each change.
- **Forgot the password?** `docker compose exec myshelf node dist/cli.js reset-login` prints a new setup code.
- **Updating:** `docker compose pull && docker compose up -d`.

Everything lives in `data/`: the SQLite database (keys, account, cache) and a JSON file per profile in
`data/profiles/`, which also works as a backup.

## Configuration

Keys, profiles and the account are managed in the editor (**Settings**). Environment variables, all optional:

| Variable | Default | |
|---|---|---|
| `BASE_URL` | — | public address, used in install links and by AI clients (HTTPS) |
| `TMDB_TOKEN` / `TMDB_API_KEY` | — | TMDB key, copied into the database at startup (or set it in the editor) |
| `TRAKT_CLIENT_ID`, `MDBLIST_API_KEY`, `TVDB_API_KEY` | — | optional sources, same as above |
| `TRUST_PROXY` | private networks | which proxies may set `X-Forwarded-*` |
| `PORT` / `LISTEN_HOST` | `7000` / `0.0.0.0` | |
| `PAGE_SIZE` | `50` | titles per catalog page |
| `CATALOG_TTL` | `10800` | seconds a row stays fresh (served while refreshing up to 4× longer) |
| `WARMUP` | `1` | refresh home rows in the background; `0` = only when a client asks |
| `CACHE_MAX_MB` | `1024` | upper bound of the cache; expired entries are dropped daily anyway |
| `DATA_DIR` | `/data` in Docker | database and profile files |

## Profiles

A profile is a JSON file: the editor writes it in `data/profiles/`, and files dropped there are loaded at startup
(the file name becomes the profile's name in URLs). The CLI covers the same ground:

```sh
docker compose exec myshelf node dist/cli.js import /data/my-export.json --slug home
docker compose exec myshelf node dist/cli.js list              # install addresses
docker compose exec myshelf node dist/cli.js catalogs home     # what is served, what is disabled and why
docker compose exec myshelf node dist/cli.js token home --new  # new private address (reinstall the addon)
```

<details>
<summary>Profile format</summary>

```jsonc
{
  "name": "Home",
  "language": "en-US",          // TMDB language for titles, descriptions, posters
  "region": "US",               // country for streaming services and release dates
  "catalogs": [                 // home rows, in order
    { "id": "tmdb_trending_movies", "type": "movie", "name": "Trending", "source": { "kind": "builtin" } },
    { "id": "my_row", "type": "series", "name": "…", "home": false, "shuffle": "daily", "hideUnreleased": true,
      "posterShape": "landscape", "dedupe": true, "source": { … } }
  ],
  "collections": [ … ],         // Nuvio collections
  "search": { "enabled": true, "anime": true }
}
```

`"dedupe": true` leaves out titles already among the first 20 of the rows above (same type). `"home": false` keeps a
catalog out of the home, reachable from collections. The token (the private part of the address) is kept in the
database; add `"token": "…"` (16+ characters) to pin it. `"search"`: `"enabled": false` turns the search rows off,
`"anime": false` keeps anime among the other results instead of a row of their own. See [`examples/profile.json`](examples/profile.json).

| `source.kind` | Fields | Notes |
|---|---|---|
| `builtin` | — | ready-made catalog, from the `id` (below) |
| `tmdb` | `path`, `params`, `maxItems` | any TMDB list endpoint (`/discover/movie`, `/trending/tv/week`…). Values may use `$today`, `$today-30d`, `$today+1w`, `$today-6m`, `$region` |
| `tmdb_collections` | `ids` | TMDB collections (franchises) by release date |
| `trakt` | `path` | e.g. `/movies/watched/weekly` |
| `mdblist` | `listId` | |
| `anime_airing` | `days` | anime with an episode in the last N days |
| `chart` | `service`, `region` | top 10 of a service (below) |
| `addon` | `url`, `catalog`, `maxItems` | a catalog of another Stremio addon: its `manifest.json` address and the catalog ID |
| `list` | `items` | hand-picked titles in this order: IMDb (`tt…`) or TMDB (`tmdb:…`) IDs, up to 500 |
| `merged` | `members`, `strategy` | `interleave` (default) or `sequential`; members are catalog IDs |

Ready-made IDs are `<family>_<key>[_<variant>]_<type>`, with `<type>` `movies` or `series`:

| ID | Example |
|---|---|
| `genre_<genre>[_latest\|_toprated]_<type>` | `genre_scifi_toprated_movies` |
| `studio_<studio>[_latest\|_toprated]_<type>` | `studio_a24_movies` |
| `franchise_<mcu\|dceu\|dcu\|spiderman\|xmen\|avengers\|batman\|superman>_<type>` | `franchise_mcu_movies` |
| `network_<natgeo\|discovery\|history\|pbs\|hbo\|bbc>[_latest\|_toprated]_series` | `network_pbs_series` |
| `service_<service>[_latest\|_toprated\|_originals\|_top50]_<type>` | `service_netflix_latest_movies` |
| `chart_<service>_<type>` | `chart_netflix_series` |
| `tmdb_<popular\|trending\|now_playing\|upcoming\|airing_today\|on_the_air\|top_rated\|new_digital\|all>_<type>` | `tmdb_trending_series` |
| `trakt_<most_watched\|most_played\|trending\|popular\|anticipated>_<type>` | `trakt_anticipated_movies` |
| `mdblist_<listId>_<type>`, `anime_airing_series` | `mdblist_2477_movies` |

Genres, studios and services are listed in `src/catalogs/registry.ts` and `src/catalogs/services.ts`.

**Streaming charts.** No free source of per-country charts allows automated use, so the top 10 is approximated with
TMDB: titles trending this week that the service offers in your region, filled up with its most popular recent
titles. If another addon you use serves real charts, give the row the `addon` source and keep its ID, so merged rows
and collections keep working.

</details>

## AI assistant (MCP)

MyShelf can be driven by an AI assistant through the [Model Context Protocol](https://modelcontextprotocol.io). It is
off by default: turn it on in **Settings → AI**. Then you can ask things like "add a row of Korean thrillers since
2000", "make a collection of the Studio Ghibli films", "move the anime rows to the top", "undo that" or "send it to
my Nuvio profiles".

The assistant can read profiles, search titles, preview rows before adding them, edit rows, collections, folders and
settings, create profiles, refresh rows, read the server status and send a profile to Nuvio. Changes are saved at
once and each one lands in the version history (**Settings → Profile → Versions**), so it can be undone from there
or by asking. If the editor has unsaved changes to the same profile, the assistant is told to warn you, and the Home
shows which assistant is working on the profile. It never sees or changes API keys, the editor's account or Nuvio
logins, and cannot delete profiles. **Status** lists the last changes and actions of AI clients.

The assistant connects from outside, so MyShelf needs a public HTTPS address in `BASE_URL`.

- **Claude** (web, desktop and mobile apps): copy the address from Settings → AI (`https://<your server>/mcp`).
  In Claude, open Settings → Connectors → Add custom connector, paste it and connect: you sign in to the MyShelf
  editor and allow access. The connector then works in every Claude app of your account.
- **Claude Code:** in Settings → AI create a personal token; the dialog shows the command to run, like
  `claude mcp add --transport http myshelf https://<your server>/mcp --header "Authorization: Bearer msp_…"`.

Connected clients and tokens can be revoked in Settings → AI. Changing the editor's password, "Log out other
devices" and `reset-login` revoke all of them.

## Development

```sh
npm install --include=dev
npm run dev        # server on :7000, reads .env
npm test
npm run dev:web    # editor on Vite's dev server, API proxied to :7000
```

The server is TypeScript run directly by Node; the editor (`web/`) is React, Vite and Tailwind, with its texts in
`web/src/locales/`.

## Credits

- [TMDB](https://www.themoviedb.org): this product uses the TMDB API but is not endorsed or certified by TMDB.
  Streaming availability on TMDB comes from JustWatch.
- [IMDb non-commercial datasets](https://developer.imdb.com/non-commercial-datasets/) for episode numbering,
  downloaded by each installation.
- [TheTVDB](https://thetvdb.com) for episodes, with your own key.
- [ARM](https://arm.haglund.dev), [Fribb's anime-lists](https://github.com/Fribb/anime-lists),
  [AniList](https://anilist.co) and [Kitsu](https://kitsu.io) for anime.
- [Inter](https://rsms.me/inter/) (OFL) in the editor and the banner,
  [Archivo Black](https://fonts.google.com/specimen/Archivo+Black) (OFL) on collection covers.

TMDB and IMDb data are for personal, non-commercial use; cached TMDB data is kept at most six months. Not
affiliated with Stremio, Nuvio, TMDB or Xperience.

## License

MyShelf is licensed under the [AGPL-3.0-or-later](LICENSE). See also [`NOTICE`](NOTICE).
