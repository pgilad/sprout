# Sprout

Sprout is a growth journal you run on your own computer or server. Record your children’s height and weight, compare their growth over time, and see estimated percentiles.

![Sprout overview with height charts and the latest measurements for two children](docs/images/growth-overview.png)

*The screenshots show fictional profiles and measurements.*

## Quick start

Clone this repository and install [mise](https://mise.jdx.dev/). From the project folder, run these commands.

```fish
mise install
mise run setup
mise run start
```

Open [Sprout](http://127.0.0.1:3000). Select **Add first child**, then **Add measurement** to record height, weight, or both.

## Hosting and data

Sprout stores profiles, measurements, and photos in a SQLite database at `$XDG_DATA_HOME/sprout/journal.sqlite3`. If `XDG_DATA_HOME` is unset, it uses `~/.local/share/sprout/journal.sqlite3`. Set `SPROUT_DB` to use an existing database or a different path.

Local setup listens only on your computer and allows use without sign-in. For remote access, use HTTPS and enable Pocket ID sign-in. Everyone who can sign in can view and edit the same journal.

The [deployment guide](docs/deploy.md) shows how to run Sprout with Docker, set up HTTPS and Pocket ID, and back up your journal. The [growth chart guide](web/src/lib/reference/README.md) explains chart views and the WHO reference data.

## Development

Run `mise run api` and `mise run web` in separate terminals to work on the Rust server and SvelteKit app. Run `mise run check` for code checks and `mise run test` for the HTTP tests. See the [GitHub Actions workflow](.github/workflows/ci.yaml) for CI and Docker publishing.

If you change `SPROUT_ADDR`, set `GROWTH_API_ORIGIN` for the web server to match.

## Help and license

Use [GitHub Issues](https://github.com/pgilad/sprout/issues) for bugs and questions. To report a security problem, see the [security policy](SECURITY.md).

Sprout’s source code is available under the [MIT License](LICENSE). See the [growth reference sources](web/src/lib/reference/README.md#sources) for the bundled WHO data.
