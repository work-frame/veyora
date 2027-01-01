#!/bin/sh
# Builds one version of the shop into one file, for deploy/switch.sh on the server.
#
#   deploy/release.sh <folder outside the repository>
#
# The version is the date and hash of the current commit. Uncommitted changes are
# refused, and a version is never built twice, so a version always means the same code.
# The images are built from the commit itself, not from this folder: a file that Git
# ignores is not reported above, and must not become public. Checked by test-release.sh.
#
# NEVER RUN TWO RELEASES AT THE SAME TIME on one computer, also not from two copies of the
# repository or into two folders. Both use the names veyora-api:building and
# veyora-web:building, so one could give its version to the other's images, or fail.
set -eu
folder=${1:?Name a folder for the release}
cd "$(dirname "$0")/.."
if [ -n "$(git status --porcelain)" ]; then echo "There are uncommitted changes. A version must be a commit." >&2; exit 1; fi
commit=$(git rev-parse HEAD)
release=$(git log -1 --format=%cd --date=format:%Y%m%d "$commit")-$(git rev-parse --short=12 "$commit")
mkdir -p "$folder"
folder=$(cd "$folder" && pwd)
file=veyora-$release.tar.gz
for image in veyora-api veyora-web; do
  if docker image inspect "$image:$release" > /dev/null 2>&1; then echo "$image:$release exists already. Versions are never replaced." >&2; exit 1; fi
done
if [ -e "$folder/$file" ]; then echo "$folder/$file exists already. Versions are never replaced." >&2; exit 1; fi

# The final names are given only once both images are built and saved, so a failure
# leaves nothing behind that looks like a version.
done=no
cleanup() {
  rm -f "$folder/$file.part" "$folder/$file.tar" "$folder/$file.source"
  docker image rm "veyora-api:building" "veyora-web:building" > /dev/null 2>&1 || true
  if [ $done = no ]; then docker image rm "veyora-api:$release" "veyora-web:$release" > /dev/null 2>&1 || true; rm -f "$folder/$file" "$folder/$file.sha256"; fi
}
trap cleanup EXIT
trap 'exit 1' INT TERM
git archive --format=tar -o "$folder/$file.source" "$commit"
for part in api web; do docker build -f deploy/Dockerfile --target $part --build-arg RELEASE="$release" -t "veyora-$part:building" - < "$folder/$file.source"; done
for part in api web; do docker tag "veyora-$part:building" "veyora-$part:$release"; done
docker save -o "$folder/$file.tar" "veyora-api:$release" "veyora-web:$release"
gzip -c "$folder/$file.tar" > "$folder/$file.part"
mv "$folder/$file.part" "$folder/$file"
(cd "$folder" && sha256sum "$file" > "$file.sha256")
done=yes
echo "Version $release: $folder/$file"
