# Deploy Sprout with Docker and Caddy

## Run locally with Docker

Build and start Sprout from the project folder.

```fish
docker build --tag sprout:local .
docker run --rm --read-only \
  --publish 127.0.0.1:3000:3000 \
  --mount type=volume,source=sprout-data,target=/var/lib/sprout \
  sprout:local
```

Open [Sprout](http://127.0.0.1:3000). Docker creates the `sprout-data` volume on the first run. Use the same volume each time to keep your journal.

## Set up HTTPS and Pocket ID

For remote access, serve Sprout and Pocket ID over HTTPS. Sprout must be able to reach the Pocket ID issuer URL. Everyone who can sign in can view and edit the same journal.

1. In Pocket ID, create a **Confidential** client. Add `/api/auth/callback` to your Sprout origin to get the callback URL. For example, use `https://sprout.example.com/api/auth/callback`. Sprout uses PKCE during sign-in. [Pocket ID client setup](https://pocket-id.org/docs/setup/connect-an-app)
2. In the client’s **Access** tab, select the groups that can sign in. Copy the **Issuer**, **Client ID**, and **Client secret** for the Sprout settings below.

This example runs Caddy on the Docker host. Point your Sprout domain to that host and allow Caddy to serve HTTP and HTTPS. Add this site to your Caddyfile.

```caddyfile
sprout.example.com {
	reverse_proxy 127.0.0.1:3000
}
```

In a directory outside the source repository, save the Pocket ID client secret in a file named `oidc-client-secret`. Give the container user, UID `65532`, read access to that file. Keep access limited to the accounts that need it.

In the same directory, save these settings in `sprout.env`. Replace the example addresses and client ID with your own values.

```dotenv
SPROUT_PUBLIC_URL=https://sprout.example.com
SPROUT_OIDC_ISSUER=https://id.example.com
SPROUT_OIDC_CLIENT_ID=your-pocket-id-client-id
SPROUT_OIDC_CLIENT_SECRET_FILE=/run/secrets/oidc-client-secret
```

`SPROUT_PUBLIC_URL` must be the HTTPS origin you open in the browser. For `SPROUT_OIDC_ISSUER`, use the issuer URL shown by Pocket ID. You can use `SPROUT_OIDC_CLIENT_SECRET` to supply the secret directly instead of a secret file. If Pocket ID uses a private certificate authority, mount its PEM bundle read-only and set `SPROUT_OIDC_CA_FILE` to the path inside the container.

Start Sprout from that directory. Use `sprout:local` from the local build above or replace it with an available [Docker Hub version tag](https://hub.docker.com/r/pgilad/sprout/tags). Stop any local container that is already using port `3000` and the journal volume before you start this one.

```fish
docker run --detach --name sprout --restart unless-stopped --read-only \
  --publish 127.0.0.1:3000:3000 \
  --env-file sprout.env \
  --mount 'type=volume,source=sprout-data,target=/var/lib/sprout' \
  --mount "type=bind,source=$PWD/oidc-client-secret,target=/run/secrets/oidc-client-secret,readonly" \
  sprout:local
```

Open your Sprout address and select **Continue with Pocket ID**. Sprout checks the Pocket ID token at sign-in. Each authenticated journal request starts a new 24-hour idle period. The Sprout session ends after 24 hours without a journal request or 30 days after sign-in, whichever comes first. Signing out ends the session immediately. Access changes in Pocket ID apply the next time a user signs in.

For local use without sign-in, omit the Pocket ID settings. Sprout reports incomplete sign-in settings at startup. Use `SPROUT_ADDR` if you need to change the server’s listen address.

The image checks `/healthz` after startup. It returns HTTP `204` when Sprout can query SQLite. The probe works with sign-in enabled and can run when Pocket ID is down. Check the current result with `docker inspect --format '{{.State.Health.Status}}' sprout`.

## Back up and restore the journal

Stop Sprout before you copy the volume so the database and its side files stay consistent. Use a new backup filename for each copy. The archive contains the journal, photos, and session data. Keep it in a private location.

```fish
umask 077
set -l backup sprout-data-(date +%Y%m%d-%H%M%S).tar.gz
docker stop sprout
and docker run --rm --mount 'type=volume,source=sprout-data,target=/data,readonly' \
  busybox:1.37 tar -czf - -C /data . > "$backup.partial"
and mv "$backup.partial" "$backup"
docker start sprout
```

To restore, choose a new volume name and point `backup` to your archive.

```fish
set -l backup /path/to/sprout-backup.tar.gz
docker volume create sprout-restored
docker run --rm --interactive --mount 'type=volume,source=sprout-restored,target=/data' \
  busybox:1.37 tar -xzpf - -C /data < "$backup"
```

Stop and rename the existing container. Run the deployment command with `source=sprout-restored` to start Sprout on the restored volume. Check the profiles and measurements before you remove the original volume.

## Publish a Docker image

Publishing a GitHub release with a tag such as `v0.1.0` builds and publishes the Linux AMD64 and ARM64 image under that version tag. The [workflow](../.github/workflows/ci.yaml) uses the `DOCKERHUB_USERNAME` variable and the `DOCKERHUB_TOKEN` secret.

Keep version tags immutable. The workflow updates `latest` when GitHub marks the release as latest. If that update fails, select **Re-run failed jobs** to let the workflow check and reuse the published version tag.
