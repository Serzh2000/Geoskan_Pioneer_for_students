#!/bin/bash
# Forced SSH command on the server. Input: git archive --format=tar.gz HEAD:simulator.
# Install: install -m 755 deploy/server/deploy-simulator.sh /usr/local/bin/deploy-simulator
set -euo pipefail

APP=${PIONEER_DEPLOY_APP:-/var/www/fastuser/data/www/simulator.sakoryagin.ru}
DATA=${PIONEER_DEPLOY_DATA:-/var/lib/pioneer-sim}
BACKUPS=${PIONEER_DEPLOY_BACKUPS:-/root}
PM2_NAME=${PIONEER_DEPLOY_PM2_NAME:-simulator-server}
ORIGIN=${PIONEER_DEPLOY_ORIGIN:-https://simulator.sakoryagin.ru}
export PATH=/root/.nvm/versions/node/v26.8.1/bin:$PATH

# Keep staging off the web root and on the same filesystem, so each promotion is a rename.
APP=$(cd "$APP" && pwd -P)
STAGE=$(mktemp -d "$(dirname "$APP")/.pioneer-deploy.XXXXXXXX")
NEXT=$STAGE/next
PREVIOUS=$STAGE/previous
STAMP=$(date +%Y%m%d-%H%M%S)-${STAGE##*.}
BUILD_LOG="$BACKUPS/build-ci-$STAMP.log"
LOCK="$(dirname "$APP")/.pioneer-deploy.lock"
locked=false
stopped=false
promoted=()

ready() {
    local dir=$1 checks=$2 attempt
    for ((attempt=0; attempt<checks; attempt++)); do
        if curl -fsS --max-time 8 -H 'Cache-Control: no-cache' "$ORIGIN/?deploy=$STAMP" -o "$STAGE/served.html" &&
            cmp -s "$dir/dist/public/index.html" "$STAGE/served.html" &&
            curl -fsS --max-time 8 "$ORIGIN/api/auth/me" -o "$STAGE/me.json" &&
            node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1])); process.exit(j.user === null ? 0 : 1)' "$STAGE/me.json"; then
            return 0
        fi
        sleep 2
    done
    return 1
}

finish() {
    local result=$? rollback=0 name
    trap - EXIT HUP INT TERM
    set +e
    if "$stopped"; then
        echo 'Возвращаю прежнее приложение и его зависимости.' >&2
        pm2 stop "$PM2_NAME" >/dev/null 2>&1
        for name in "${promoted[@]}"; do
            # If the first rename itself failed, the candidate is still under NEXT and live is untouched.
            if [[ ! -e "$NEXT/$name" && ! -L "$NEXT/$name" ]]; then
                mv -- "$APP/$name" "$NEXT/$name" || rollback=1
            fi
            if [[ -e "$PREVIOUS/$name" || -L "$PREVIOUS/$name" ]]; then
                mv -- "$PREVIOUS/$name" "$APP/$name" || rollback=1
            fi
        done
        if (( rollback == 0 )); then
            # An older production entrypoint may rebuild from source on restart.
            PIONEER_PREBUILT=1 pm2 restart "$PM2_NAME" --update-env && ready "$APP" 180 || rollback=1
        fi
    fi
    if (( rollback )); then
        echo "Откат требует проверки. Старые файлы: $PREVIOUS. Журнал: $BUILD_LOG" >&2
        # Keep the old files and lock so another deploy cannot overwrite the recovery state.
        exit 4
    fi
    rm -rf -- "$STAGE"
    if "$locked"; then rmdir -- "$LOCK"; fi
    exit "$result"
}
trap finish EXIT
trap 'exit 130' HUP INT TERM
mkdir "$LOCK" || { echo "Выкладка уже идёт или ожидает восстановления: $LOCK" >&2; exit 2; }
locked=true
mkdir "$NEXT" "$PREVIOUS"
cat > "$STAGE/release.tgz"
tar -xzf "$STAGE/release.tgz" --no-same-owner -C "$NEXT"
[[ -f "$NEXT/package.json" && -f "$NEXT/package-lock.json" ]] || { echo 'В архиве нет package.json или package-lock.json.' >&2; exit 2; }

# Never import runtime data or machine configuration from a release.
shopt -s nullglob dotglob
for entry in "$NEXT"/*; do
    case "${entry##*/}" in
        data|.env|.well-known|dist|node_modules) echo "Недопустимый путь в архиве: ${entry##*/}" >&2; exit 2 ;;
        .env.*) [[ ${entry##*/} == .env.example ]] || { echo 'Рабочий .env передан в архиве.' >&2; exit 2; } ;;
    esac
done

echo "Подготавливаю релиз. Журнал: $BUILD_LOG"
(
    cd "$NEXT"
    export PIONEER_VENDOR_CACHE="$APP/static/vendor"
    npm ci --include=dev --no-audit --no-fund
    npm run build
) > "$BUILD_LOG" 2>&1
[[ -s "$NEXT/dist/server.js" && -s "$NEXT/dist/public/index.html" && -d "$NEXT/node_modules" ]]

if [[ -x "$BACKUPS/backup-pioneer-sim.sh" ]]; then "$BACKUPS/backup-pioneer-sim.sh"; fi
if [[ -d "$DATA" ]]; then cp -a -- "$DATA" "$BACKUPS/pioneer-sim-data-before-ci-$STAMP"; fi
tar -czf "$BACKUPS/app-before-ci-$STAMP.tgz" --exclude=./node_modules -C "$APP" .

# APP itself stays in place, as do its data/, .env, certificates and other host-owned entries.
# A complete built release, including its matching dependency tree, swaps in while PM2 is stopped.
stopped=true
pm2 stop "$PM2_NAME"
for entry in "$NEXT"/*; do
    name=${entry##*/}
    promoted+=("$name")
    if [[ -e "$APP/$name" || -L "$APP/$name" ]]; then mv -- "$APP/$name" "$PREVIOUS/$name"; fi
    mv -- "$entry" "$APP/$name"
done
PIONEER_PREBUILT=1 pm2 restart "$PM2_NAME" --update-env
ready "$APP" 30 || { echo 'Новый релиз не прошёл проверку страницы и API.' >&2; exit 3; }
stopped=false
echo "Выложено: $STAMP"
