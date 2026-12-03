#!/bin/bash
# Exercises the actual npm ci and npm build offline. PM2 and the public reverse proxy are fixture commands.
set -euo pipefail
script=$(cd "$(dirname "$0")" && pwd)/deploy-simulator.sh
repo=$(cd "$(dirname "$script")/../.." && pwd)
fixture=$(mktemp -d)
trap 'rm -rf -- "$fixture"' EXIT
export PIONEER_DEPLOY_APP="$fixture/live" PIONEER_DEPLOY_DATA="$fixture/state" PIONEER_DEPLOY_BACKUPS="$fixture/backups"
app=$PIONEER_DEPLOY_APP
src=$fixture/source
mkdir -p "$app/dist/public" "$app/node_modules/old" "$app/data" "$src/vendor" "$fixture/bin" "$PIONEER_DEPLOY_DATA" "$PIONEER_DEPLOY_BACKUPS"
export PATH="$fixture/bin:$PATH"
export PM2_TRACE="$fixture/pm2.log"
printf old > "$app/dist/public/index.html"
printf old > "$app/dist/server.js"
printf old > "$app/version"
printf keep > "$app/data/users"
printf keep > "$app/.env"
printf keep > "$PIONEER_DEPLOY_DATA/messages.json"
echo '{"name":"fixture-lib","version":"1.0.0"}' > "$src/vendor/package.json"
echo 'module.exports = "from npm ci"' > "$src/vendor/index.js"
mkdir -p "$app/static/vendor/pyodide" "$app/static/vendor/mediapipe"
printf asset > "$app/static/vendor/pyodide/runtime.js"
printf damaged > "$app/static/vendor/mediapipe/model"
printf private > "$app/static/vendor/pyodide/unlisted"
cp "$repo/simulator/scripts/read-vendor-cache.cjs" "$src/read-vendor-cache.cjs"
echo '{"name":"sim-fixture","version":"1.0.0","scripts":{"postinstall":"node prepare.cjs","build":"node build.cjs"},"devDependencies":{"fixture-lib":"file:vendor"}}' > "$src/package.json"
cat > "$src/prepare.cjs" <<'JS'
const fs = require('fs/promises');
const assert = require('assert/strict');
const sha = require('crypto').createHash('sha256').update('asset').digest('hex');
const cached = require('./read-vendor-cache.cjs');
(async () => {
    const expected = await cached('pyodide', 'runtime.js', sha);
    assert.equal(expected?.toString(), 'asset');
    assert.equal(await cached('mediapipe', 'model', sha), null);
    assert.equal(await cached('pyodide', 'missing.js', sha), null);
    await fs.mkdir('static/vendor/pyodide', { recursive: true });
    await fs.writeFile('static/vendor/pyodide/runtime.js', expected);
})().catch(error => { console.error(error); process.exitCode = 1; });
JS
cat > "$src/build.cjs" <<'JS'
const fs = require('fs');
if (require('fixture-lib') !== 'from npm ci' || process.env.FAIL === 'build') process.exit(2);
fs.mkdirSync('dist/public', {recursive: true});
fs.copyFileSync('version', 'dist/public/index.html');
fs.copyFileSync('version', 'dist/server.js');
JS
printf new > "$src/version"
printf new > "$src/new-file"
(cd "$src" && npm pack --quiet ./vendor >/dev/null)
# A packed local dependency behaves like a registry tarball on both Windows and Linux.
node -e 'const fs=require("fs"), p=process.argv[1], j=JSON.parse(fs.readFileSync(p)); j.devDependencies["fixture-lib"]="file:fixture-lib-1.0.0.tgz"; fs.writeFileSync(p,JSON.stringify(j))' "$src/package.json"
(cd "$src" && npm install --package-lock-only --offline --ignore-scripts --no-audit --no-fund >/dev/null)

cat > "$fixture/bin/pm2" <<'SH'
#!/bin/bash
printf '%s %s\n' "$1" "$(cat "$PIONEER_DEPLOY_APP/version")" >> "$PM2_TRACE"
if [[ ${FAIL:-} == restart && $1 == restart && $(cat "$PIONEER_DEPLOY_APP/version") == new ]]; then exit 1; fi
SH
cat > "$fixture/bin/curl" <<'SH'
#!/bin/bash
set -eu
target=${!#}
if [[ "$*" == *api/auth/me* ]]; then
    if [[ ${FAIL:-} == api && $(cat "$PIONEER_DEPLOY_APP/version") == new ]]; then echo '{}' > "$target"; else echo '{"user":null}' > "$target"; fi
else
    cp "$PIONEER_DEPLOY_APP/dist/public/index.html" "$target"
fi
SH
cat > "$fixture/bin/mv" <<'SH'
#!/bin/bash
if [[ ${FAIL:-} == swap && $2 == */next/node_modules ]]; then exit 1; fi
exec /usr/bin/mv "$@"
SH
# Skip health retry delays in a fixture with synchronous commands.
printf '#!/bin/bash\nexit 0\n' > "$fixture/bin/sleep"
chmod +x "$fixture"/bin/*
archive=$fixture/release.tgz
tar -czf "$archive" -C "$src" .
assert_old() {
    [[ $(cat "$app/dist/public/index.html") == old && $(cat "$app/version") == old && -d "$app/node_modules/old" ]]
    [[ ! -e "$app/new-file" && ! -e "$app/node_modules/fixture-lib" ]]
    [[ $(cat "$app/data/users") == keep && $(cat "$app/.env") == keep && $(cat "$PIONEER_DEPLOY_DATA/messages.json") == keep ]]
    [[ ! -e "$fixture/.pioneer-deploy.lock" ]]
}
run_failure() {
    local fail=$1
    : > "$PM2_TRACE"
    if FAIL=$fail bash "$script" < "$archive"; then echo "Expected failure: $fail" >&2; exit 1; fi
    assert_old
    if [[ $fail == install || $fail == build ]]; then [[ ! -s "$PM2_TRACE" ]]; else grep -qx 'restart old' "$PM2_TRACE"; fi
}

run_failure build
run_failure swap
run_failure restart
run_failure api
cp "$src/package.json" "$fixture/valid.json"
echo '{"name":"sim-fixture","version":"1.0.0","dependencies":{"missing-fixture":"file:absent"}}' > "$src/package.json"
tar -czf "$archive" -C "$src" .
run_failure install
cp "$fixture/valid.json" "$src/package.json"
tar -czf "$archive" -C "$src" .
: > "$PM2_TRACE"
bash "$script" < "$archive"
grep -qx 'restart new' "$PM2_TRACE"
[[ $(cat "$app/dist/public/index.html") == new && -e "$app/node_modules/fixture-lib/index.js" && ! -e "$app/node_modules/old" ]]
[[ $(cat "$app/static/vendor/pyodide/runtime.js") == asset && ! -e "$app/static/vendor/pyodide/unlisted" ]]
[[ $(cat "$app/data/users") == keep && $(cat "$app/.env") == keep && $(cat "$PIONEER_DEPLOY_DATA/messages.json") == keep ]]

# Exercise the public production lifecycle without performing the full simulator build in this minimal fixture.
cmd=$fixture/entrypoint
mkdir -p "$cmd/scripts" "$cmd/dist"
cp "$repo/simulator/scripts/build-for-production.cjs" "$cmd/scripts/"
node -e 'const fs=require("fs"); const {preprod,prod}=JSON.parse(fs.readFileSync(process.argv[1])).scripts; fs.writeFileSync(process.argv[2],JSON.stringify({scripts:{preprod,prod,build:"node build.cjs"}}))' "$repo/simulator/package.json" "$cmd/package.json"
echo 'require("fs").appendFileSync("calls","build\n")' > "$cmd/build.cjs"
echo 'require("fs").appendFileSync("calls","start\n")' > "$cmd/dist/server.js"
(cd "$cmd" && npm run prod >/dev/null && PIONEER_PREBUILT=1 npm run prod >/dev/null)
[[ $(cat "$cmd/calls") == $'build\nstart\nstart' ]]
echo 'Deployment fixture passed (ci, build, swap, restart, HTTP rollback and success).'
