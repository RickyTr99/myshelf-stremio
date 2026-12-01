<p align="center">
  <img src=".github/banner.png" alt="MyShelf" width="640">
</p>

MyShelf is a catalog addon for [Stremio](https://www.stremio.com) and Nuvio that you host yourself. You put together
your home in a web editor, with rows from TMDB, Trakt, MDBList, AniList or other addons and, for Nuvio, collections.
It also serves the details pages. One container, your own API keys.

<p align="center">
  <img src=".github/screenshots/home-v2.webp" alt="Home: collections and rows in one list, with a live preview" width="100%">
</p>

## Features

- Rows from TMDB (trending, popular or any `discover` query, with dates like "last 30 days"), Trakt, MDBList,
  AniList (anime airing this week), the top 10 of a streaming service, catalogs of other Stremio addons, or a list
  of titles you pick yourself.
- Web editor with a live preview of every row and a form for TMDB queries (genres, years, rating, language,
  services). Each save is kept in a version history, so you can go back.
- Merged rows, daily or weekly shuffle, and an option to skip titles already shown in the rows above.
- Nuvio collections and folders, with about 250 ready-made catalogs (genres, studios, franchises, services,
  networks) and covers made from a backdrop and the studio's logo.
- Send to Nuvio: link your Nuvio accounts and push the addon, the collections and the home order to the profiles
  you choose. Your other addons and collections in Nuvio stay as they are.
- Details pages in your language, with episodes, cast, trailers and IMDb rating. Anime get Kitsu IDs, and episode
  IDs follow IMDb's numbering when its seasons differ.
- Search that ranks by title match and also understands an actor's name, "Dune 2021", IMDb IDs and links.
- When a source is down, the row is served from its last good copy.
- Optional AI access over MCP: ask Claude for new rows, a collection or a whole new home.
- Several profiles, each with its own private install link. Xperience exports can be imported.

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
      # Public HTTPS address (behind a reverse proxy)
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

Open `http://<server>:7000/` and enter the setup code (it's in the log, or run
`docker compose exec myshelf node dist/cli.js setup-code`). The wizard then creates your editor account, asks for
the TMDB key and makes a first profile: example rows, empty, or from a file. **Install** gives you the address to add
in Stremio or Nuvio, with a QR code.

- Stremio and Nuvio need HTTPS (except on localhost): put MyShelf behind a reverse proxy and set `BASE_URL`.
- For Nuvio, link your account in Install (or Settings → Nuvio) and use **Send to Nuvio**. Without an account you can
  import `collections.json` (same address as `manifest.json`) in Nuvio, again after each change.
- Forgot the password? `docker compose exec myshelf node dist/cli.js reset-login` prints a new setup code.
- To update: `docker compose pull && docker compose up -d`.

All data is in `data/`: the SQLite database (keys, account, cache) and one JSON file per profile in
`data/profiles/`, which you can keep as a backup.

## Configuration

Keys, profiles and the account are set in the editor. Environment variables, all optional:

| Variable | Default | |
|---|---|---|
| `BASE_URL` | — | public HTTPS address (install links, Send to Nuvio, AI access) |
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

Each profile is a JSON file in `data/profiles/`. The editor writes it there, and files you put there are loaded at
startup (the file name becomes the profile's slug). From the command line:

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

**Streaming charts.** There's no free source of per-country charts that allows automated use, so the top 10 is an
approximation from TMDB: titles trending this week that the service has in your region, topped up with its most
popular recent titles. If another addon you use has real charts, switch the row to the `addon` source and keep its
ID, so merged rows and collections still work.

</details>

## AI access (MCP)

Off by default: turn it on in **Settings → AI**. An MCP client such as Claude can then read and edit your profiles.
You can ask things like "add a row of Korean thrillers from 2000 on", "make a Studio Ghibli collection", "move the
anime rows up", "undo that" or "send it to Nuvio".

Changes are saved right away and kept in the version history (Settings → Profile → Versions), so you can roll them
back there or ask the assistant to. It can't see API keys, the editor account or Nuvio logins, and it can't delete
profiles. **Status** lists what it did recently.

Claude connects from the internet, so `BASE_URL` must be a public HTTPS address.

- **Claude** (web, desktop, mobile): in Claude, Settings → Connectors → Add custom connector, paste the address shown
  in Settings → AI (`https://<server>/mcp`), then sign in to MyShelf and allow access.
- **Claude Code:** create a personal token in Settings → AI and run the command it shows:

  ```sh
  claude mcp add --transport http myshelf https://<server>/mcp --header "Authorization: Bearer msp_…"
  ```

To disconnect a client, revoke it in Settings → AI. Changing the password or running `reset-login` disconnects all
of them.

## Development

```sh
npm install --include=dev
npm run dev        # server on :7000, reads .env
npm test
npm run dev:web    # editor on Vite's dev server, API proxied to :7000
```

The server is TypeScript run directly by Node. The editor (`web/`) uses React, Vite and Tailwind; its texts are in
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
