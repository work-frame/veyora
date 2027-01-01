#!/bin/sh
# Checks how a version is built, how it reads its settings, and going forward and back.
# Needs Docker, and the internet for npm.
#
#   deploy/test-release.sh
#
# Works on a temporary copy of this folder as it is now, with uncommitted changes. It never
# changes the repository, publishes no port and uses no database. The API is replaced by a
# small program where it would need a database, and the tunnel by one that never contacts
# Cloudflare.
#
# Everything it makes in Docker carries a random name of its own, so it may run beside a real
# release, a running shop or another test. At the end, also after Ctrl+C or a failure, it stops
# its builds and removes exactly what has that name. Only untagged build layers stay, because
# Docker does not say whose they are. They hold no canary. It never prunes.
#
# It uses the Docker behind the local socket that "docker context" names, and none of the
# settings of the shell it starts in. No Docker command may wait for ever. If the cleanup cannot
# be verified in time, the test says so and fails.
set -eu
# Before any Docker command: no Docker that the surrounding shell has chosen, not even a local one.
if [ -n "${DOCKER_HOST:-}" ] || [ -n "${DOCKER_CONTEXT:-}" ]; then
  echo "DOCKER_HOST or DOCKER_CONTEXT is set. This test does not use a Docker chosen that way. Run: unset DOCKER_HOST DOCKER_CONTEXT" >&2
  exit 1
fi
unset COMPOSE_FILE COMPOSE_PROFILES COMPOSE_ENV_FILES COMPOSE_PATH_SEPARATOR RELEASE SITE_ADDRESS API_ADDRESS RECORD PRETEND FAIL_AT
docker=$(command -v docker) || { echo "Docker is not installed." >&2; exit 1; }
command -v timeout > /dev/null || { echo "The command timeout is missing. It belongs to GNU coreutils." >&2; exit 1; }
quick() { # Docker before the test begins. Says why it failed.
  result=0
  timeout -k 2 20 "$docker" "$@" || result=$?
  case $result in
    0) ;;
    124|137) echo "Docker did not answer within 20 seconds." >&2;;
    *) echo "Docker reported an error. Perhaps its daemon does not run." >&2;;
  esac
  return $result
}
# The endpoint of "docker context use", if there is one. This does not contact it yet.
endpoint=$(quick context inspect --format '{{.Endpoints.docker.Host}}') || { echo "The settings of Docker could not be read." >&2; exit 1; }
case $endpoint in
  unix:///var/run/docker.sock|unix:///run/docker.sock|"unix:///run/user/$(id -u)/docker.sock") ;;
  *) echo "Docker commands go to $endpoint. This test uses only the usual local sockets of Docker. Run: docker context use default" >&2; exit 1;;
esac
# From here on every command, also of Compose and of the scripts tested, goes exactly there.
unset DOCKER_CONTEXT
export DOCKER_HOST="$endpoint"
# Somebody may still have led one of these sockets to another computer. A different name shows
# that. The same name is no proof, because two computers can have the same.
answers=$(quick info --format '{{.Name}}') || { echo "No usable Docker at $endpoint." >&2; exit 1; }
if [ "$answers" != "$(uname -n)" ]; then
  echo "At $endpoint answers the computer \"$answers\", not this one, \"$(uname -n)\". Nothing was done there." >&2
  exit 1
fi
cd "$(dirname "$0")/.."
work=$(mktemp -d)
id=$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')
name="veyora-release-test-$id"
subnet="198.18.$(printf '%d' "0x$(echo "$id" | cut -c1-2)")" # A range kept for tests, not the shop's.
release=
second=
broken=20270101-ffffffffffff
by_hand=
releasing=
stop_seconds=40    # For our builds to end after they were asked to.
cleanup_seconds=120 # For everything that the cleanup asks of Docker, together.
deadline=
bounded() { # Docker, in the cleanup never longer than what is left of its time. Notes why it failed.
  if [ -z "$deadline" ]; then docker "$@"; return; fi
  seconds=$((deadline - $(date +%s)))
  result=124
  if [ "$seconds" -gt 0 ]; then
    result=0
    timeout --foreground -k 2 "$seconds" "$docker" "$@" || result=$?
  fi
  case $result in 0) ;; 124|137) echo timeout >> "$work/trouble";; *) echo error >> "$work/trouble";; esac
  return $result
}
stop_ours() { # Sends a signal to the Docker commands that we started.
  while read -r pid; do
    # The name or folder proves that the number still belongs to us.
    case $(ps -o args= -p "$pid" 2> /dev/null) in *"$name"*|*"$work"*) kill "-$1" "$pid" 2> /dev/null || true;; esac
  done < "$work/commands"
}
images() { # Ours, in the given format. Fails if Docker does not answer.
  all=$(bounded images --format "$1") || return 1
  echo "$all" | grep "^$name-" || true
}
containers() { bounded ps -aq --filter "label=com.docker.compose.project=$name" && bounded ps -aq --filter "label=$name"; }
networks() { bounded network ls -q --filter "label=com.docker.compose.project=$name"; }
ours() { containers && networks && images '{{.Repository}}:{{.Tag}}'; } # Fails if any question was not answered.
cleanup() {
  status=$?
  trap - EXIT
  trap '' INT TERM HUP
  set +e
  [ -z "$releasing" ] || kill "$releasing" 2> /dev/null
  # Again and again, because one may be about to start. Ended by a file: signals are ignored now.
  # Commands that do not end in time are killed. What they leave carries our name.
  (
    until=$(($(date +%s) + stop_seconds))
    while [ ! -e "$work/stopped" ]; do
      if [ "$(date +%s)" -lt "$until" ]; then stop_ours TERM; else
        for job in $by_hand $releasing; do kill -KILL "$job" 2> /dev/null; done
        stop_ours KILL
      fi
      sleep 0.2
    done
  ) &
  watcher=$!
  for job in $by_hand $releasing; do wait "$job"; done 2> /dev/null
  touch "$work/stopped"
  wait $watcher
  stop_ours KILL
  deadline=$(($(date +%s) + cleanup_seconds))
  for container in $(containers); do bounded rm -f -v "$container" > /dev/null 2>&1; done
  for network in $(networks); do bounded network rm "$network" > /dev/null; done
  # Without --no-prune, Docker would also remove untagged images that may be older than this test.
  for image in $(images '{{.Repository}}:{{.Tag}}'); do bounded image rm --no-prune "$image" > /dev/null; done
  : > "$work/trouble"
  if ! left=$(ours); then
    if grep -q timeout "$work/trouble"; then why="Docker did not answer within $cleanup_seconds seconds"; else why="Docker reported an error, perhaps because its daemon does not run"; fi
    echo "WRONG The cleanup is NOT verified: $why. Containers, networks and images may be left. Look for the name $name"
    status=1
  elif [ -n "$left" ]; then
    echo "WRONG left behind, with the name $name: $left"
    status=1
  fi
  rm -rf "$work"
  if [ -e "$work" ]; then echo "WRONG left behind: $work"; status=1; fi
  exit "$status"
}
export COMPOSE_PROJECT_NAME="$name"
: > "$work/commands"
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
failed=0
check() {
  if [ -e "$work/silent" ]; then echo "WRONG Docker did not answer in time: $(cat "$work/silent"). The test stops here."; exit 1; fi
  if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "WRONG $1"; echo "      expected: $2"; echo "      found:    $3"; failed=1; fi
}

# 1. A copy in which everything is committed, as release.sh requires.
mkdir "$work/shop" "$work/release"
git ls-files -z --cached --others --exclude-standard | tar --null -T - -cf - | tar -xf - -C "$work/shop"
cd "$work/shop"
git init -q .
git add -A
git -c user.name=test -c user.email=test@example.test -c commit.gpgsign=false commit -q -m "Release test"

# 2. Canaries: files that Git ignores, in folders that become public, and in the API's source.
#    The last one is ignored only by this copy's own settings, which no list of ours can know.
canary="canary-$$-$(date +%s)"
printf 'css/canary.txt\ndeploy/names.yaml\ndeploy/wrong-*.sh\n' >> .git/info/exclude
for file in js/.env.local assets/canary.log admin/canary.key css/canary.txt backend/src/.env.local; do echo "$canary" > "$file"; done
check "Git does not report the canaries" "" "$(git status --porcelain)"
check "the canaries exist" 5 "$(grep -rlF "$canary" js assets admin css backend/src | wc -l | tr -d ' ')"

# 3. The real release script, with a "docker" in front of the real one. It gives our images
#    their own names, notes each command so that it can be stopped, ends one that takes far
#    too long, and can keep a copy of everything a build is given.
mkdir "$work/bin"
export REAL_DOCKER="$docker" TEST_NAME="$name" COMMANDS="$work/commands" SILENT="$work/silent"
cat > "$work/bin/docker" <<'WRAPPER'
#!/bin/sh
[ -z "${RECORD:-}" ] || echo "$*" >> "$RECORD/calls"
if [ "$1" = "${FAIL_AT:-}" ]; then echo "Refused by the test" >&2; exit 1; fi
for argument; do
  shift
  case $argument in veyora-api:*|veyora-web:*) argument="$TEST_NAME-${argument#veyora-}";; esac
  set -- "$@" "$argument"
done
copy=
if [ "$1" = build ] && [ -n "${RECORD:-}" ]; then
  for context; do :; done # The last argument.
  echo "$context" >> "$RECORD/given"
  if [ "$context" = - ]; then copy="$RECORD/$(wc -l < "$RECORD/given" | tr -d ' ').tar"; cat > "$copy"; fi
fi
if [ -n "${PRETEND:-}" ]; then # Only record. Nothing exists yet, and everything succeeds.
  case "$1 $2" in "image inspect") exit 1;; "save -o") : > "$3";; esac
  exit 0
fi
# After one command without an answer, the following ones do not wait for the same again.
if [ -e "$SILENT" ]; then echo "Docker did not answer an earlier command." >&2; exit 124; fi
seconds=300
case "$1 $2" in
  build*) seconds=1200; shift; set -- build --force-rm "$@";;
  "image rm") shift 2; set -- image rm --no-prune "$@";;
  run*) shift; set -- run --label "$TEST_NAME" "$@";;
esac
# In a shell of its own, which notes its number and then becomes the command.
limited() { sh -c 'echo $$ >> "$COMMANDS"; exec "$@"' sh timeout --foreground -k 5 "$seconds" "$REAL_DOCKER" "$@"; }
result=0
if [ -n "$copy" ]; then limited "$@" < "$copy" || result=$?; else limited "$@" || result=$?; fi
case $result in 124|137) echo "docker $1 $2, within $seconds seconds" > "$SILENT";; esac
exit $result
WRAPPER
chmod 755 "$work/bin/docker"
export PATH="$work/bin:$PATH"
git archive --format=tar -o "$work/committed.tar" HEAD
record() { RECORD="$work/record-$1"; mkdir "$RECORD"; export RECORD; }
judge() { # Whether the builds recorded there were given the commit and nothing else.
  given=$(tr '\n' ' ' < "$work/record-$1/given")
  [ "$given" = "- - " ] || echo "not exactly two archives: $given"
  for number in 1 2; do cmp -s "$work/committed.tar" "$work/record-$1/$number.tar" || echo "build $number did not get the committed archive"; done
  ! grep -qaF "$canary" "$work/record-$1"/*.tar 2> /dev/null || echo "a canary was sent"
}

# First, that this judgement notices wrong scripts: one that builds from the folder, and one
# that does so before building from the commit. The second would produce clean images.
sed 's|- < "$folder/$file.source"|.|' deploy/release.sh > deploy/wrong-folder.sh
awk '/docker build/ { wrong = $0; sub(/- < "\$folder\/\$file.source"/, ".", wrong); print wrong } { print }' deploy/release.sh > deploy/wrong-double.sh
chmod 755 deploy/wrong-*.sh
export PRETEND=1
for kind in folder double; do
  record $kind
  deploy/wrong-$kind.sh "$work/pretended-$kind" > /dev/null
done
unset PRETEND RECORD
check "a release built from the folder is noticed" "not exactly two archives: . . 
build 1 did not get the committed archive
build 2 did not get the committed archive" "$(judge folder)"
check "a release built from the folder and then from the commit is noticed" "not exactly two archives: . . - - 
build 1 did not get the committed archive
build 2 did not get the committed archive" "$(judge double)"

# Meanwhile, a build by hand for part 4, from a second copy. It holds only canaries that
# .dockerignore must stop, so that none reaches Docker and stays in its layers.
cp -r . "$work/by-hand"
rm "$work/by-hand/css/canary.txt"
(cd "$work/by-hand" && exec docker build -q -f deploy/Dockerfile --target web --build-arg RELEASE="$name" -t "$name-by-hand:1" .) > /dev/null 2>&1 &
by_hand=$!
# In the background, so that an interruption is dealt with at once.
make_release() { deploy/release.sh "$work/release" > "$work/build.log" 2>&1 & releasing=$!; result=0; wait $releasing || result=$?; releasing=; return $result; }
record real
if ! make_release; then tail -20 "$work/build.log"; echo "WRONG release.sh failed"; exit 1; fi
unset RECORD
release=$(git log -1 --format=%cd --date=format:%Y%m%d)-$(git rev-parse --short=12 HEAD)
in_image() { docker run --rm --pull never --network none --entrypoint sh "$1" -c "$2"; }
check "the real release: two builds, each given exactly the committed archive, no canary" "" "$(judge real)"
check "it saves both images under their real names" "veyora-api:$release veyora-web:$release" "$(sed -n 's/^save -o [^ ]* //p' "$work/record-real/calls")"
check "no canary in the public image" "" "$(in_image "veyora-web:$release" "grep -rlF '$canary' /srv /etc/caddy || true")"
check "no canary in the API's image" "" "$(in_image "veyora-api:$release" "grep -rlF '$canary' /app || true")"
git ls-files -- ':(glob)*.html' admin assets css js | grep -v '^design-system.html$' | LC_ALL=C sort > "$work/expected"
in_image "veyora-web:$release" "cd /srv && find . -type f" | sed 's|^\./||' | LC_ALL=C sort > "$work/found"
check "the public files are exactly the committed ones ($(wc -l < "$work/expected" | tr -d ' '))" "" "$(diff "$work/expected" "$work/found" || true)"
# Not only the names. The API is compiled, so its programs are compared by name and its migrations by content.
in_image "veyora-web:$release" "cd /srv && find . -type f -exec sha256sum {} +" | sed 's|  \./|  |' | LC_ALL=C sort > "$work/found"
tr '\n' '\0' < "$work/expected" | xargs -0 sha256sum | LC_ALL=C sort > "$work/hashes"
check "with exactly the committed content" "" "$(diff "$work/hashes" "$work/found" || true)"
in_image "veyora-api:$release" "cd /app/dist && find . -name '*.js'" | sed 's|^\./||; s|js$|ts|' | LC_ALL=C sort > "$work/found"
git ls-files backend/src | sed 's|^backend/src/||' | LC_ALL=C sort > "$work/expected"
check "every program of the API comes from a committed file ($(wc -l < "$work/found" | tr -d ' '))" "" "$(LC_ALL=C comm -13 "$work/expected" "$work/found")"
check "the API has exactly the committed migrations" "$(cd backend/migrations && sha256sum *)" "$(in_image "veyora-api:$release" "cd /app/migrations && sha256sum *")"
check "only the finished version is left in the release folder" "veyora-$release.tar.gz veyora-$release.tar.gz.sha256" "$(ls -A "$work/release" | tr '\n' ' ' | sed 's/ $//')"

# 4. The build by hand. .dockerignore stops the known kinds; only release.sh stops all.
if ! wait $by_hand; then echo "WRONG the build by hand failed"; exit 1; fi
by_hand=
check "by hand: no secrets, keys or logs" "" "$(in_image "$name-by-hand:1" "test -f /srv/index.html || echo 'no pages'; grep -rlF '$canary' /srv || true")"

# 5. Settings, as the application itself reads them in the API's container. All values are invented.
cd deploy
cat > api.env <<'SETTINGS'
# A comment
DATABASE_URL=postgresql://veyora_api:pa$word1@db.invalid:5432/postgres?sslmode=verify-full&sslrootcert=/etc/veyora/database-ca.crt
PUBLIC_ORIGIN=https://shop.example
SMTP_URL=smtps://user:$start-${HOME}-$$-end$@mail.invalid:465
MAIL_FROM=Veyora <no-reply@shop.example>
SUPABASE_URL=https://project.supabase.co
SUPABASE_SECRET_KEY=sb_secret_$HOME_and_$1_and_$
SETTINGS
echo 'TUNNEL_TOKEN=invented$HOME' > tunnel.env
# The real files with our names and our network range, which the shop on this computer may be using.
addresses=$(SITE_ADDRESS=x RELEASE=x docker compose -f compose.yaml config 2> /dev/null | sed -n 's/.*\(ipv4_address\|CONNECTOR_ADDRESS\): //p')
check "Caddy believes the address that the connector has" "172.31.250.2 172.31.250.2" "$(echo $addresses)"
cat > names.yaml <<NAMES
services:
  api: { image: "$name-api:\${RELEASE}" }
  web: { image: "$name-web:\${RELEASE}", environment: { CONNECTOR_ADDRESS: $subnet.2 } }
  connector: { networks: { edge: { ipv4_address: $subnet.2 } } }
networks:
  edge:
    ipam: !override
      config: [{ subnet: $subnet.0/24, ip_range: $subnet.128/25 }]
NAMES
printf 'SITE_ADDRESS=shop.example\nCOMPOSE_FILE=compose.yaml:names.yaml\nRELEASE=%s\n' "$release" > .env
chmod 600 api.env tunnel.env
echo "invented certificate" > database-ca.crt
grep -v '^#' api.env > "$work/api.expected"
in_api() { docker compose run --rm -T --no-deps --pull never api node --input-type=module -e "$1" 2> "$work/compose.log"; }
found=$(in_api "
  import { parseEnv } from '/app/dist/config/env.js';
  const env = parseEnv(process.env);
  for (const name of ['DATABASE_URL', 'PUBLIC_ORIGIN', 'SMTP_URL', 'MAIL_FROM', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY']) console.log(name + '=' + env[name]);" || cat "$work/compose.log")
check "the application receives every value exactly, with each \$" "$(cat "$work/api.expected")" "$found"
check "Compose has nothing to warn about" "" "$(grep -i 'variable is not set' "$work/compose.log" || true)"

# 6. The certificate, owned by root as on a server that root manages.
as_root() { docker run --rm --pull never --network none --user 0 --entrypoint sh -v "$PWD:/d" "veyora-api:$release" -c "$1"; }
readable="try { (await import('node:fs')).readFileSync('/etc/veyora/database-ca.crt'); console.log('user ' + process.getuid() + ' can read it'); } catch (e) { console.log(e.code); }"
as_root "chown 0:0 /d/database-ca.crt && chmod 644 /d/database-ca.crt"
check "root's certificate with mode 644" "user 1000 can read it" "$(in_api "$readable")"
as_root "chmod 600 /d/database-ca.crt"
check "root's certificate with mode 600" "EACCES" "$(in_api "$readable")"
check "switch.sh refuses that, and says what to do" "The API cannot read deploy/database-ca.crt. It is public, unlike the other files. Run: chmod 644 deploy/database-ca.crt" "$(./switch.sh "$release" 2>&1 || true)"
as_root "chmod 644 /d/database-ca.crt"
chmod 644 api.env
check "switch.sh still refuses secrets that others can read" "Others can read deploy/api.env. Run: chmod 600 deploy/api.env" "$(./switch.sh "$release" 2>&1 || true)"

chmod 600 api.env

# 7. Another version, a failed one, and builds that fail.
cd ..
state() { ls -A "$work/release" | tr '\n' ' '; (cd "$work/release" && cat ./*.sha256 | sha256sum); images '{{.Repository}}:{{.Tag}} {{.ID}}' > "$work/images" || od -An -N8 -tx1 /dev/urandom; LC_ALL=C sort "$work/images"; } # Without an answer, never equal.
before=$(state)
check "a version is never built twice" "veyora-api:$release exists already. Versions are never replaced." "$(deploy/release.sh "$work/release" 2>&1 || true)"
check "and the existing one is untouched" "$before" "$(state)"
echo "<!-- second version -->" >> about.html
check "uncommitted changes are refused" "There are uncommitted changes. A version must be a commit." "$(deploy/release.sh "$work/release" 2>&1 || true)"
commit() { git -c user.name=test -c user.email=test@example.test -c commit.gpgsign=false commit -q -m "$1"; }
git add about.html && commit "Second version"
export FAIL_AT=save
if make_release; then echo "WRONG a release that cannot be saved must fail"; failed=1; fi
export FAIL_AT=
check "a release that cannot be saved leaves no file and no tag" "$before" "$(state)"
git rm -q backend/tsconfig.json && commit "Cannot be built"
if make_release; then echo "WRONG a broken version must fail"; failed=1; fi
check "Docker itself refused the broken version" 1 "$(grep -c 'tsconfig.json.*\(not found\|no such file\|does not exist\)' "$work/build.log" | sed 's/^[1-9][0-9]*$/1/')"
check "a build that fails leaves no file and no tag" "$before" "$(state)"
git reset -q --hard HEAD~1
if ! make_release; then tail -20 "$work/build.log"; echo "WRONG the second release failed"; exit 1; fi
second=$(git log -1 --format=%cd --date=format:%Y%m%d)-$(git rev-parse --short=12 HEAD)
for part in api web; do printf 'FROM %s-%s:%s\nLABEL org.opencontainers.image.version=%s\nENV BROKEN=1\n' "$name" $part "$second" "$broken" | docker build -q -t "veyora-$part:$broken" - > /dev/null 2>&1; done

# 8. Going forward and back, with the real compose.yaml and switch.sh, from the release files.
cd deploy
cat > stand-in.yaml <<STANDIN
services:
  api:
    command: ["node", "-e", "if (process.env.BROKEN) process.exit(1); require('http').createServer((q, r) => r.end(JSON.stringify(q.headers))).listen(4000); process.on('SIGTERM', () => process.exit())"]
    healthcheck: { interval: 1s, retries: 3, start_period: 1s }
  web:
    healthcheck: { interval: 1s }
  connector:
    image: "$name-api:\${RELEASE}"
    entrypoint: ["node", "-e", "setInterval(() => {}, 1000); process.on('SIGTERM', () => process.exit())"]
    healthcheck: { test: ["CMD", "true"], interval: 1s }
STANDIN
printf 'SITE_ADDRESS=shop.example\nCOMPOSE_FILE=compose.yaml:names.yaml:stand-in.yaml\n' > .env
chmod 644 .env
docker image rm "veyora-api:$release" "veyora-web:$release" "veyora-api:$second" "veyora-web:$second" > /dev/null
switch() { ./switch.sh "$@" 2>&1 | grep -E '^(Running version|Version |To go back|deploy/|The shop)' || true; }
versions() { # What the containers really run, from the version inside their images.
  for part in api web; do docker inspect --format '{{index .Config.Labels "org.opencontainers.image.version"}}' "$(docker compose ps -q $part)"; done | tr '\n' ' '
}
ask() { docker compose exec -T connector node -e "require('http').get({ host: 'web', port: 8080, path: '$1', headers: { Host: 'shop.example', 'CF-Connecting-IP': '203.0.113.9', 'X-Forwarded-For': '6.6.6.6' } }, (r) => { let b = ''; r.on('data', (d) => b += d); r.on('end', () => console.log(r.statusCode, $2)); })"; }
page() { ask /about.html "b.includes('second version') ? 'second' : 'first'"; }
modes() { stat -c '%a %n' api.env tunnel.env database-ca.crt compose.yaml switch.sh; }
running() { cat .env releases.log; stat -c '%a' .env; docker compose ps -q --no-trunc | LC_ALL=C sort; page; }
modes_before=$(modes)
check "the first version starts from its file" "Running version $release. Before: none." "$(switch "$release" "$work/release")"
check "visitors get it" "200 first" "$(page)"
check ".env has mode 600, also if it was wider" 600 "$(stat -c '%a' .env)"
check ".env keeps its other lines" "SITE_ADDRESS=shop.example COMPOSE_FILE=compose.yaml:names.yaml:stand-in.yaml RELEASE=$release " "$(tr '\n' ' ' < .env)"
check "no other file changed its mode" "$modes_before" "$(modes)"
check "the API gets one visitor address, not the forged one" "200 203.0.113.9" "$(ask /api/x "JSON.parse(b)['x-forwarded-for']")"
now=$(running)
for secret in api.env tunnel.env; do
  mv $secret "$work/$secret"
  check "without $secret nothing starts" "deploy/$secret is missing. Create it from deploy/$secret.example, with chmod 600. Nothing was changed." "$(./switch.sh "$second" "$work/release" 2>&1 || true)"
  mv "$work/$secret" $secret
  check "and the running version is untouched" "$now" "$(running)"
done
touch .env.new && chmod 666 .env.new # As if left behind by something else.
check "forward to the second version" "Running version $second. Before: $release." "$(switch "$second" "$work/release")"
check "visitors get the second" "200 second" "$(page)"
check "both containers run the second" "$second $second " "$(versions)"
check ".env has mode 600 again" 600 "$(stat -c '%a' .env)"
check "a version that cannot start says how to go back" "Version $broken did not start. See: docker compose logs api web
To go back, if the database allows it: deploy/switch.sh $second" "$(switch "$broken")"
check ".env has mode 600 also then" 600 "$(stat -c '%a' .env)"
check "back to the second" "Running version $second. Before: $second." "$(switch "$second")"
check "back to the first, although the shell names the second" "Running version $release. Before: $second." "$(export RELEASE="$second"; switch "$release")"
check "both containers run the first" "$release $release " "$(versions)"
check "visitors get the first again" "200 first" "$(page)"
# A healthy web container of the wrong version, as if a file had fixed its image.
printf 'services: { web: { image: "%s-web:%s" } }\n' "$name" "$release" > ../../wrong.yaml
check "a healthy container of another version is not accepted" "Version $second was asked for, but web runs another image. See: docker compose ps
To go back, if the database allows it: deploy/switch.sh $release" "$(export COMPOSE_FILE=compose.yaml:names.yaml:stand-in.yaml:../../wrong.yaml; switch "$second")"
check "back again" "Running version $release. Before: $release." "$(switch "$release")"
check "the log tells the whole story" "running $release running $second failed $broken running $second running $release failed $second running $release " "$(awk '{ printf "%s %s ", $2, $3 }' releases.log)"
docker tag "veyora-web:$release" veyora-web:20270101-eeeeeeeeeeee && docker tag "veyora-api:$release" veyora-api:20270101-eeeeeeeeeeee
now=$(running)
check "a moved tag is refused" "veyora-api:20270101-eeeeeeeeeeee really contains version \"$release\"." "$(./switch.sh 20270101-eeeeeeeeeeee 2>&1 || true)"
docker image rm veyora-web:20270101-eeeeeeeeeeee veyora-api:20270101-eeeeeeeeeeee > /dev/null
echo damage >> "$work/release/veyora-$second.tar.gz"
docker image rm "veyora-api:$second" "veyora-web:$second" "veyora-api:$broken" "veyora-web:$broken" > /dev/null
check "a damaged file is refused" "veyora-$second.tar.gz: FAILED" "$(./switch.sh "$second" "$work/release" 2>&1 | head -1)"
check "and the running version is untouched by both" "$now" "$(running)"
docker compose down -t 1 > /dev/null 2>&1
# Without Cloudflare there is no tunnel and no token. Checked up to the missing version, so that no port opens.
rm tunnel.env
check "the setup without Cloudflare needs no tunnel.env" "Version 20270101-dddddddddddd is not on this server. Name the folder with veyora-20270101-dddddddddddd.tar.gz." "$(COMPOSE_FILE=compose.yaml:compose.direct.yaml ./switch.sh 20270101-dddddddddddd 2>&1 || true)"

if [ $failed = 0 ]; then echo "All checks passed."; else echo "Some checks failed."; exit 1; fi
