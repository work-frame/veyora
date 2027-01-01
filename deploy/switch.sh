#!/bin/sh
# Runs a version of the shop on this server. The same command goes forward and back.
#
#   deploy/switch.sh <version> [folder with the release files]
#
# deploy/.env must name the domain: SITE_ADDRESS=shop.example
# It changes only the application. The database is never changed, forward or back: read
# "Going back" in docs/deployment.md first. For the setup without Cloudflare, set
# COMPOSE_FILE=compose.yaml:compose.direct.yaml.
set -eu
release=${1:?Name the version, such as 20270102-0123456789ab}
folder=${2:-}
case $release in *[!0-9a-f-]*|"") echo "This is not a version: $release" >&2; exit 1;; esac
if [ -n "$folder" ]; then folder=$(cd "$folder" && pwd); fi
cd "$(dirname "$0")"

# They hold passwords. Only their owner may read them. Checked before anything changes.
setup=${COMPOSE_FILE:-$(sed -n 's/^COMPOSE_FILE=//p' .env 2> /dev/null || true)}
for secret in api.env tunnel.env; do
  if [ ! -f $secret ]; then
    case $secret:$setup in tunnel.env:*compose.direct.yaml*) continue;; esac # Without Cloudflare there is no tunnel.
    echo "deploy/$secret is missing. Create it from deploy/$secret.example, with chmod 600. Nothing was changed." >&2
    exit 1
  fi
  if [ -n "$(find $secret -perm /077)" ]; then echo "Others can read deploy/$secret. Run: chmod 600 deploy/$secret" >&2; exit 1; fi
done
if [ ! -f database-ca.crt ]; then echo "deploy/database-ca.crt is missing." >&2; exit 1; fi
# The API runs as another user than whoever manages this server.
if [ -z "$(find database-ca.crt -perm -004)" ]; then echo "The API cannot read deploy/database-ca.crt. It is public, unlike the other files. Run: chmod 644 deploy/database-ca.crt" >&2; exit 1; fi

missing=0
for image in veyora-api veyora-web; do docker image inspect "$image:$release" > /dev/null 2>&1 || missing=1; done
if [ $missing = 1 ]; then
  file=veyora-$release.tar.gz
  if [ -z "$folder" ] || [ ! -f "$folder/$file" ]; then echo "Version $release is not on this server. Name the folder with $file." >&2; exit 1; fi
  (cd "$folder" && sha256sum -c "$file.sha256")
  docker load -i "$folder/$file"
fi
# A tag can be moved by hand; the version inside the image cannot.
for image in veyora-api veyora-web; do
  inside=$(docker image inspect "$image:$release" --format '{{index .Config.Labels "org.opencontainers.image.version"}}')
  if [ "$inside" != "$release" ]; then echo "$image:$release really contains version \"$inside\"." >&2; exit 1; fi
done

# Compose prefers a RELEASE that is already set in this shell to the one in .env.
export RELEASE="$release"

# The last version that really ran, not one that failed to start.
previous=$(awk '$2 == "running" { v = $3 } END { print v }' releases.log 2> /dev/null || true)
note() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $1 $release" >> releases.log; }
rm -f .env.new
(umask 077; { grep -v '^RELEASE=' .env 2> /dev/null || true; echo "RELEASE=$release"; } > .env.new) # Mode 600.
mv .env.new .env
give_up() {
  note failed
  echo "$1" >&2
  if [ -n "$previous" ] && [ "$previous" != "$release" ]; then echo "To go back, if the database allows it: deploy/switch.sh $previous" >&2; fi
  exit 1
}
if ! docker compose up -d --wait --wait-timeout 120 api web; then give_up "Version $release did not start. See: docker compose logs api web"; fi
# Healthy is not enough. Each container must run exactly the image that was checked above.
for part in api web; do
  wanted=$(docker image inspect --format '{{.Id}}' "veyora-$part:$release")
  runs=$(docker inspect --format '{{.Image}}' "$(docker compose ps -q $part)" || true)
  if [ "$runs" != "$wanted" ]; then give_up "Version $release was asked for, but $part runs another image. See: docker compose ps"; fi
done
note running
echo "Running version $release. Before: ${previous:-none}."
# Separately: a problem at Cloudflare is no reason to go back to another version.
if ! docker compose up -d --wait --wait-timeout 90; then
  echo "The shop runs, but the tunnel is not connected. See: docker compose logs connector" >&2
  exit 1
fi
