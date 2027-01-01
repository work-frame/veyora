#!/bin/sh
# Backs up the shop's database into one file, with a checksum beside it.
#
#   DATABASE_URL="<owner's address>" deploy/backup.sh <folder outside the repository>
#
# Needs the PostgreSQL client tools, version 17 or newer. The file holds customers'
# names, addresses and orders: keep it private, with a copy off the server. Images are
# in Supabase Storage and are not included.
set -eu
umask 077
# The address holds a password, so it must not become an argument, which everyone can see.
if [ -z "${VEYORA_DATABASE_SET:-}" ]; then
  : "${DATABASE_URL:?Set DATABASE_URL to the address of the owner of the tables}"
  exec node "$(dirname "$0")/with-database.mjs" sh "$0" "$@"
fi
folder=${1:?Name a folder for the backup}
mkdir -p "$folder"
cd "$folder"
name=veyora-$(date -u +%Y%m%d-%H%M%S).dump
# Under a temporary name, so that an interrupted backup is never mistaken for a good one.
trap 'rm -f "$name.part"' EXIT
pg_dump --format=custom --schema=public --no-owner --file="$name.part"
pg_restore --list "$name.part" > /dev/null
mv "$name.part" "$name"
sha256sum "$name" > "$name.sha256"
echo "Saved $folder/$name"
