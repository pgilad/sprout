# Deploy Sprout with Docker and Caddy

## Set up HTTPS and sign-in

This example runs Caddy on the Docker host. Point `sprout.example.com` to that host and allow Caddy to serve HTTP and HTTPS. In Pocket ID, follow the [sign-in setup](../README.md#sign-in-with-pocket-id) and set the callback URL to `https://sprout.example.com/api/auth/callback`.

Add this site to your Caddyfile.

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

Start Sprout from that directory. Use a published [version tag](https://hub.docker.com/r/pgilad/sprout/tags) for the image.

```fish
docker run --detach --name sprout --restart unless-stopped --read-only \
  --publish 127.0.0.1:3000:3000 \
  --env-file sprout.env \
  --mount 'type=volume,source=sprout-data,target=/var/lib/sprout-journal' \
  --mount "type=bind,source=$PWD/oidc-client-secret,target=/run/secrets/oidc-client-secret,readonly" \
  pgilad/sprout:v0.1.0
```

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
