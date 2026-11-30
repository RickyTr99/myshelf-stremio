# Contributing

Thanks for your interest in MyShelf. Bug reports, ideas and pull requests are welcome.

## Before you start

- For a bug, open an issue with the steps to reproduce it, the MyShelf version and the client (Stremio or Nuvio).
- For a new feature or a new data source, open an issue first, so we can agree on it before you write the code.
- Never include API keys, install tokens or personal addresses in issues, logs or screenshots.

## Data sources

MyShelf only uses sources whose terms allow it. Before proposing a new source, read its terms of use: sources that
forbid automated access (for example Cinemeta, JustWatch or scraped websites) can't be added. Keys are always the
user's own: no key goes in the code.

## Development

You need Node.js 22.18 or later: it runs the TypeScript sources directly.

```sh
npm install --include=dev
npm run build:web     # the editor (web/)
npm run dev           # the server, restarted on changes
npm run dev:web       # the editor with hot reload (optional)
```

Copy `.env.example` to `.env` to set the port and the data directory.

Before opening a pull request:

```sh
npm run typecheck
npm test
cd web && npm run build
```

CI runs the same checks on every pull request.

## Guidelines

- Code and comments in English. Interface texts go in `web/src/locales/` (English and Italian); keep them short.
- Node runs the sources without a build step, so no TypeScript enums or parameter properties, and imports end in `.ts`.
- One container and SQLite: no extra services.
- Add or update tests in `test/` for changes to the server.
- Keep pull requests small and focused on one change.

## License

By contributing, you agree that your contributions are licensed under the
[GNU Affero General Public License v3.0 or later](LICENSE).
