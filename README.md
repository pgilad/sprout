<p align="center">
  <img src="web/static/icons/sprout-192.png" alt="Sprout’s storybook giraffe" width="104" height="104">
</p>

<h1 align="center">Sprout</h1>

<p align="center">A local growth journal for families. Track height and weight and see how each child grows over time.</p>

<p align="center">
  <a href="#run-locally">Run locally</a> ·
  <a href="#run-with-docker">Docker</a> ·
  <a href="#read-the-charts">Read the charts</a> ·
  <a href="#sign-in-with-pocket-id">Pocket ID</a> ·
  <a href="#development">Development</a>
</p>

![Sprout overview with an illustrated giraffe and rabbit, two example children’s height curves, and their latest measurements](docs/images/growth-overview.png)

*The screenshots use fictional profiles and measurements.*

## Run locally

Install [mise](https://mise.jdx.dev/) and run these commands from the project folder.

```fish
mise install
mise run setup
mise run start
```

Open [Sprout](http://127.0.0.1:3000) and select **Add first child**. Set up a profile with a name, date of birth, gender, and an optional photo. Then select **Add measurement** and enter height in centimeters, weight in kilograms, or both.

Each child has one entry per date. Use the measurement history to edit or delete an entry, or to fill in a value you missed. The first reading for each measure appears as a dot. A second reading adds a line.

## Run with Docker

Build and start Sprout from the project folder.

```fish
docker build --tag sprout:local .
docker run --rm --read-only \
  --publish 127.0.0.1:3000:3000 \
  --mount type=volume,source=sprout-data,target=/var/lib/sprout \
  sprout:local
```

Open [Sprout](http://127.0.0.1:3000). Docker creates the `sprout-data` volume on the first run. Use the same volume each time you start Sprout to keep your journal.

To use [Pocket ID](#sign-in-with-pocket-id), pass the settings with `--env-file` when you start the container. If you use a secret file or a private CA bundle, mount the file read-only and set its path inside the container.

See the [deployment guide](docs/deploy.md) for an HTTPS setup with Caddy, the container health check, and backup and restore commands.

## Read the charts

<table>
  <tr>
    <td valign="top">
      <h3>Compare measurements</h3>
      <p>Select one child, several children, or <strong>All children</strong> on the same chart.</p>
      <ul>
        <li><strong>By age</strong> puts readings taken at the same age side by side.</li>
        <li><strong>By date</strong> shows when you took each reading.</li>
        <li><strong>Since first entry</strong> starts each child at zero and shows the change from their first reading. Use it when children have large age gaps.</li>
      </ul>
      <h3>See estimated percentiles</h3>
      <p>Switch between <strong>Measurements</strong> and <strong>Percentiles</strong>. Sprout shows the percentile in parentheses next to eligible readings in the latest measurements and history.</p>
      <p>The 50th percentile is the midpoint for that age and sex in the reference. Sprout uses the WHO tables specified by Israel’s Ministry of Health. The tables cover height through 19 years 0 months and weight through 10 years 0 months.</p>
      <p><a href="web/src/lib/reference/README.md">Growth reference sources</a></p>
    </td>
    <td valign="top">
      <img src="docs/images/mobile-percentiles.png" alt="Mobile profile for the fictional child Nia, with her height percentile chart" width="265">
    </td>
  </tr>
</table>

## Where your data lives

Sprout stores profiles, measurements, and photos in one SQLite database. It uses `$XDG_DATA_HOME/sprout/journal.sqlite3` or `~/.local/share/sprout/journal.sqlite3` when `XDG_DATA_HOME` is unset. If you already have a database at another path, set `SPROUT_DB` to that file to keep using it.

The server listens only on this computer by default. Set `SPROUT_ADDR` to change the listen address.

## Sign in with Pocket ID

Sprout supports OpenID Connect (OIDC) for a shared household journal. Enable it before you make Sprout available outside your trusted network. Everyone who can sign in can view and edit the same journal.

1. Serve Sprout and Pocket ID over HTTPS. For example, use `https://sprout.example.com` and `https://id.example.com`. The Sprout server must be able to reach Pocket ID at its issuer URL.
2. In Pocket ID, create a **Confidential** client for Sprout. Set its callback URL to `https://sprout.example.com/api/auth/callback`. Sprout sends a PKCE challenge with every login.
3. In the client’s access settings, select the groups that may use Sprout. Use the **Issuer**, **Client ID**, and **Client secret** from Pocket ID to set these variables on the Sprout server. [Pocket ID client setup](https://pocket-id.org/docs/setup/connect-an-app)

| Variable | Value |
| --- | --- |
| `SPROUT_PUBLIC_URL` | The public origin for Sprout, such as `https://sprout.example.com`. Use the same address in the browser. |
| `SPROUT_OIDC_ISSUER` | The **Issuer** from Pocket ID, such as `https://id.example.com`. |
| `SPROUT_OIDC_CLIENT_ID` | The client ID for Sprout. |
| `SPROUT_OIDC_CLIENT_SECRET` | The client secret. You can set `SPROUT_OIDC_CLIENT_SECRET_FILE` to read it from a secret file instead. |
| `SPROUT_OIDC_CA_FILE` | Optional PEM certificate bundle if Pocket ID uses a private certificate authority. |

Restart Sprout and select **Continue with Pocket ID**. Signing out closes the Sprout session. Access changes in Pocket ID apply the next time a user signs in. Sprout sessions last up to eight hours and end sooner if the ID token expires first.

Leave the OIDC variables unset for local use without sign-in. Sprout reports incomplete OIDC settings at startup.

## Development

Sprout uses **SvelteKit** and **Chart.js** in the browser. The **Rust** server uses **Axum** for HTTP and **SQLx** for SQLite. In a production build, the same server serves the interface and the API. SQLite migrations run at startup.

| Command | Use |
| --- | --- |
| `mise run api` | Start the Rust API for local development. |
| `mise run web` | Start Vite in a second terminal to see frontend changes as you work. |
| `mise run check` | Check frontend types and Rust code, and test the percentile calculation. |
| `mise run test` | Build the app and test the HTTP API with a temporary database. |

Vite forwards requests to the local API. If you set `SPROUT_ADDR` for the server, set `GROWTH_API_ORIGIN` for Vite to match.

[GitHub Actions](.github/workflows/ci.yaml) checks dependencies, types, formatting, and lints, runs the app tests, and builds and starts the Docker image on Linux AMD64 and ARM64 on pushes and pull requests.

Publish a GitHub release with a tag such as `v0.1.0` to publish both platforms under that tag on [Docker Hub](https://hub.docker.com/r/pgilad/sprout). Keep version tags immutable and allow `latest` to change. The workflow updates `latest` when GitHub marks the release as latest. If that update fails, select **Re-run failed jobs** in GitHub Actions. The job checks and reuses the published version tag. Publishing uses the `DOCKERHUB_USERNAME` Actions variable and the `DOCKERHUB_TOKEN` Actions secret.
