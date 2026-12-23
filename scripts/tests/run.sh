#!/usr/bin/env bash
# Tests for the deploy and one-click update scripts (deploy.sh failures, update-runner.sh,
# update-service.sh, status and file helpers).
# Pure bash, no dependencies: bash scripts/tests/run.sh
# The runner is pointed at a stub instead of deploy.sh through EASYSEND_DEPLOY_CMD; FAKE_RC is the
# stub's exit code and FAKE_STEPS the update_step calls it makes.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$(cd "$HERE/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

E="$TMP/easysend"
PASS=0 FAIL=0 SKIP=0
ID=0123456789abcdef0123456789abcdef

pass() { PASS=$((PASS + 1)); printf '  ok   %s\n' "$1"; }
fail() { FAIL=$((FAIL + 1)); printf '  FAIL %s\n' "$1"; }
skip() { SKIP=$((SKIP + 1)); printf '  SKIP %s\n' "$1"; }
# check DESCRIPTION EXPECTED ACTUAL
check() {
  if [[ "$2" == "$3" ]]; then pass "$1"; else fail "$1 (expected '$2', got '$3')"; fi
}

cat >"$TMP/stub-deploy.sh" <<'STUB'
#!/usr/bin/env bash
source "$EASYSEND_DIR/scripts/lib/common.sh"
for s in ${FAKE_STEPS:-compose backup pull}; do update_step "$s"; done
cp "$EASYSEND_UPDATE_STATUS" "$EASYSEND_DIR/mid.json" 2>/dev/null
echo "stub args: $*"
exit "${FAKE_RC:-0}"
STUB
chmod +x "$TMP/stub-deploy.sh"

reset() {
  rm -rf "$E"
  mkdir -p "$E/scripts/lib" "$E/updates"
  cp "$SRC/lib/common.sh" "$E/scripts/lib/"
  cp "$SRC/update-runner.sh" "$SRC/update-service.sh" "$E/scripts/"
  printf 'APP_VERSION=0.1.0\n' >"$E/.env"
  unset FAKE_RC FAKE_STEPS
}
req() { printf '%b' "$1" >"$E/updates/request"; }
good_req() { req "id=$ID\nversion=${1:-0.2.0}\nrequestedAt=1700000000\n"; }
run_runner() { EASYSEND_DIR="$E" EASYSEND_DEPLOY_CMD="$TMP/stub-deploy.sh" bash "$E/scripts/update-runner.sh" >"$TMP/runner.out" 2>&1; }
jget() { grep -o "\"$1\":[^,}]*" "$E/updates/status.json" | head -n 1 | cut -d: -f2- | tr -d '"'; }
# expect DESCRIPTION STATE ERROR(or null) [STEP]
expect() {
  check "$1: state" "$2" "$(jget state)"
  check "$1: error" "$3" "$(jget error)"
  check "$1: step" "${4:-done}" "$(jget step)"
  if [[ -e "$E/updates/request" || -e "$E/.deploy/update-request" ]]; then fail "$1: request consumed"; else pass "$1: request consumed"; fi
}

echo "update-runner"

reset
run_runner
if [[ ! -e "$E/updates/status.json" ]]; then pass "no request: no-op, no status"; else fail "no request: wrote a status"; fi

reset
good_req
FAKE_RC=0 run_runner
expect "valid request" succeeded null
check "valid request: id" "$ID" "$(jget id)"
check "valid request: target" "0.2.0" "$(jget targetVersion)"
check "valid request: from" "0.1.0" "$(jget fromVersion)"
check "valid request: finishedAt set" "yes" "$([[ "$(jget finishedAt)" =~ ^[0-9]+$ ]] && echo yes || echo no)"
check "valid request: mid-run state" "running" "$(grep -o '"state":"[^"]*"' "$E/mid.json" | cut -d'"' -f4)"
check "valid request: mid-run step" "pull" "$(grep -o '"step":"[^"]*"' "$E/mid.json" | cut -d'"' -f4)"
check "valid request: mid-run id kept" "$ID" "$(grep -o '"id":"[^"]*"' "$E/mid.json" | cut -d'"' -f4)"
if grep -q 'stub args: 0.2.0 --yes' "$E/.deploy/update.log"; then pass "deploy called with version and --yes, log written"; else fail "deploy call/log"; fi

reset
mkdir -p "$E/.deploy"
echo 0.2.0 >"$E/.deploy/current-version"
good_req 0.2.0
run_runner
expect "equal version" succeeded already_current
if [[ ! -e "$E/.deploy/update.log" ]]; then pass "equal version: deploy not run"; else fail "equal version: deploy ran"; fi

bad_requests=(
  "id=$ID\nversion=0.2.0\n"
  "id=$ID\nversion=0.2.0\nrequestedAt=1\nextra=1\n"
  "id=$ID\nid=$ID\nversion=0.2.0\nrequestedAt=1\n"
  "id=$ID\nversion=v0.2.0\nrequestedAt=1\n"
  "id=$ID\nversion=0.2\nrequestedAt=1\n"
  "id=$ID\nversion=0.2.0; rm -rf /\nrequestedAt=1\n"
  "id=ABCDEF0123456789ABCDEF0123456789\nversion=0.2.0\nrequestedAt=1\n"
  "id=abc\nversion=0.2.0\nrequestedAt=1\n"
  "id=$ID\nversion=0.2.0\nrequestedAt=abc\n"
  "id=$ID\r\nversion=0.2.0\r\nrequestedAt=1\r\n"
  "id=$ID\nversion=0.2.0\ngarbage\nrequestedAt=1\n"
  ""
)
i=0
for content in "${bad_requests[@]}"; do
  i=$((i + 1))
  reset
  req "$content"
  run_runner
  expect "invalid request #$i" failed invalid_request
  if [[ ! -e "$E/.deploy/update.log" ]]; then pass "invalid request #$i: deploy not run"; else fail "invalid request #$i: deploy ran"; fi
done

reset
req "id=$ID\nversion=0.2.0\nrequestedAt=1\n$(printf 'x%.0s' $(seq 1 300))\n"
run_runner
expect "oversize request" failed invalid_request
check "oversize request: id null" "null" "$(jget id)"

reset
req "id=$ID\nversion=0.2.0\nextra=1\nrequestedAt=1\n"
run_runner
check "invalid request keeps a valid id" "$ID" "$(jget id)"

reset
echo "target" >"$TMP/linktarget"
if ln -s "$TMP/linktarget" "$E/updates/request" 2>/dev/null && [[ -L "$E/updates/request" ]]; then
  run_runner
  expect "symlink request" failed invalid_request
  check "symlink request: target untouched" "target" "$(cat "$TMP/linktarget")"
else
  skip "symlink request (symlinks not available here)"
fi

for spec in "75 failed busy" "20 failed compose" "21 failed backup" "30 rolled_back deploy" "31 failed rollback_failed" "1 failed deploy"; do
  read -r rc state error <<<"$spec"
  reset
  good_req
  FAKE_RC="$rc" run_runner
  expect "deploy exit $rc" "$state" "$error"
done

reset
good_req
echo "victim" >"$TMP/victim"
if ln -s "$TMP/victim" "$E/updates/status.json" 2>/dev/null && [[ -L "$E/updates/status.json" ]]; then
  FAKE_RC=0 run_runner
  expect "planted status symlink" succeeded null
  check "planted status symlink: replaced by a regular file" "no" "$([[ -L "$E/updates/status.json" ]] && echo yes || echo no)"
  check "planted status symlink: target untouched" "victim" "$(cat "$TMP/victim")"
else
  skip "planted status symlink (symlinks not available here)"
fi

reset
good_req
mkdir -p "$E/.deploy"
for n in 1 2 3 4 5 6 7; do
  echo old >"$E/.deploy/update-2020010${n}T000000Z-1.log"
  sleep 0.05
done
echo current >"$E/.deploy/update.log"
FAKE_RC=0 run_runner
logs=("$E/.deploy"/update-*.log)
check "log rotation keeps 5 rotated logs" "5" "${#logs[@]}"

echo "status helpers"
reset
if (
  source "$E/scripts/lib/common.sh"
  UPDATE_ID=zzz write_update_status "$E/updates/x.json" running starting
) 2>/dev/null; then fail "write_update_status accepts a bad id"; else pass "write_update_status rejects a bad id"; fi
if (
  source "$E/scripts/lib/common.sh"
  write_update_status "$E/updates/x.json" running bogus
) 2>/dev/null; then fail "write_update_status accepts a bad step"; else pass "write_update_status rejects a bad step"; fi
(
  source "$E/scripts/lib/common.sh"
  unset EASYSEND_UPDATE_STATUS
  update_step pull
)
if [[ -z "$(ls -A "$E/updates")" ]]; then pass "update_step is a no-op without EASYSEND_UPDATE_STATUS"; else fail "update_step wrote something"; fi
if (
  source "$E/scripts/lib/common.sh"
  EASYSEND_UPDATE_STATUS="$E/nonexistent-dir/status.json" update_step pull
) >/dev/null 2>&1; then pass "update_step never fails"; else fail "update_step failed on an unwritable path"; fi

echo "update-service"
if [[ "$(id -u)" == "0" ]]; then
  reset
  S="$TMP/systemd"
  svc() { EASYSEND_DIR="$E" EASYSEND_SYSTEMD_DIR="$S" EASYSEND_SKIP_SYSTEMCTL=1 bash "$E/scripts/update-service.sh" "$@" >"$TMP/svc.out" 2>&1; }
  svc install --user root
  check "install: path unit" "yes" "$([[ -f "$S/easysend-update.path" ]] && echo yes || echo no)"
  check "install: service unit" "yes" "$([[ -f "$S/easysend-update.service" ]] && echo yes || echo no)"
  if grep -q "^PathExists=$E/updates/request$" "$S/easysend-update.path"; then pass "install: PathExists"; else fail "install: PathExists"; fi
  if grep -q "^ExecStart=$E/scripts/update-runner.sh$" "$S/easysend-update.service"; then pass "install: ExecStart"; else fail "install: ExecStart"; fi
  if grep -q '"version":1' "$E/updates/runner.json"; then pass "install: runner.json"; else fail "install: runner.json"; fi
  check "install: updates mode" "2770" "$(stat -c %a "$E/updates")"
  check "install: updates owner" "1000" "$(stat -c %u "$E/updates")"
  if svc install --user root; then pass "install is idempotent"; else fail "install is idempotent"; fi
  svc status
  if grep -q 'runner.json: present' "$TMP/svc.out"; then pass "status"; else fail "status"; fi
  svc uninstall
  check "uninstall: units removed" "no" "$([[ -e "$S/easysend-update.path" || -e "$S/easysend-update.service" ]] && echo yes || echo no)"
  check "uninstall: runner.json removed" "no" "$([[ -e "$E/updates/runner.json" ]] && echo yes || echo no)"
  check "uninstall: updates kept" "yes" "$([[ -d "$E/updates" ]] && echo yes || echo no)"
  if svc install --user nosuchuser; then fail "install accepts an unknown user"; else pass "install rejects an unknown user"; fi
  rm -f "$E/updates/runner.json"
  if EASYSEND_PROTECTED_DIRS="$TMP" svc install --user root; then
    fail "install accepts a protected install dir"
  else
    pass "install rejects a protected install dir"
  fi
  check "protected dir: no units written" "no" "$([[ -e "$S/easysend-update.path" ]] && echo yes || echo no)"
  if grep -q '/opt/easysend' "$TMP/svc.out"; then pass "protected dir: message points to /opt"; else fail "protected dir: message points to /opt"; fi
else
  skip "update-service install/uninstall (needs root)"
fi

echo "install directory"
prefix_of() { EASYSEND_PROTECTED_DIRS="${2:-}" bash -c 'source "$1/lib/common.sh"; protected_install_prefix "$2"' _ "$SRC" "$1"; }
check "default list: /home is protected" "/home" "$(prefix_of /home/easysend '')"
check "default list: /root is protected" "/root" "$(prefix_of /root/easysend '')"
check "default list: /opt is fine" "" "$(prefix_of /opt/easysend '' || true)"
check "default list: /homework is not /home" "" "$(prefix_of /homework/easysend '' || true)"
RT="$(cd "$TMP" && pwd -P)"
mkdir -p "$RT/prot/inst" "$RT/free"
ln -s "$RT/prot/inst" "$RT/free/link"
check "custom list: dir inside" "$RT/prot" "$(prefix_of "$RT/prot/inst" "$RT/prot")"
check "custom list: symlink resolved" "$RT/prot" "$(prefix_of "$RT/free/link" "$RT/prot")"

echo "data location (DATA_PATH)"
reset
mkdir -p "$TMP/bin" "$TMP/data ok"
cat >"$TMP/bin/docker" <<'DOCKER'
#!/usr/bin/env bash
case "$*" in
  *" config"*) echo "name: proj" ;;
esac
exit 0
DOCKER
printf '#!/usr/bin/env bash\nexit 0\n' >"$TMP/bin/curl"
chmod +x "$TMP/bin/docker" "$TMP/bin/curl"
DATA_OK="$TMP/data ok"
# dp_check VALUE: runs check_data_path with DATA_PATH=VALUE (empty = line absent), as the current user.
dp_check() {
  if [[ -n "$1" ]]; then printf 'APP_VERSION=0.1.0\nDATA_PATH=%s\n' "$1" >"$E/.env"; else printf 'APP_VERSION=0.1.0\n' >"$E/.env"; fi
  (
    EASYSEND_DIR="$E" EASYSEND_DATA_UID="${DP_UID:-$(id -u)}" EASYSEND_DATA_GID="${DP_GID:-$(id -g)}" bash -c 'source "$1/scripts/lib/common.sh"; check_data_path' _ "$E"
  ) >"$TMP/dp.out" 2>&1
}
dp_expect() { # DESCRIPTION EXPECTED(ok|fail) VALUE [pattern]
  local rc=0
  dp_check "$3" || rc=$?
  if [[ "$2" == ok ]]; then check "$1" 0 "$rc"; else
    if ((rc != 0)) && grep -qi -- "${4:-.}" "$TMP/dp.out"; then pass "$1"; else fail "$1 (rc=$rc: $(cat "$TMP/dp.out"))"; fi
  fi
}
dp_expect "DATA_PATH unset is fine" ok ""
dp_expect "valid folder with a space" ok "$DATA_OK"
dp_expect "relative path rejected" fail "data/easysend" "absolute"
dp_expect "path with ':' rejected" fail "/mnt/a:b" "':'"
dp_expect "root rejected" fail "/" "root"
dp_expect "trailing slash rejected" fail "$DATA_OK/" "slash"
dp_expect "missing folder rejected, with the fix" fail "$TMP/nope" "install -d"
: >"$TMP/afile"
dp_expect "a file is not a directory" fail "$TMP/afile" "not a directory"
DP_UID=99999 DP_GID=99999 dp_expect "folder not writable by the api user rejected" fail "$DATA_OK" "not writable"

# deploy.sh fails early (exit 22) before anything changes; the stubs stand in for docker and curl.
printf 'APP_VERSION=0.1.0\nDATA_PATH=%s\n' "$TMP/nope" >"$E/.env"
cp "$SRC/deploy.sh" "$SRC/rollback.sh" "$SRC/backup.sh" "$SRC/uninstall.sh" "$E/scripts/"
rc=0
PATH="$TMP/bin:$PATH" EASYSEND_DIR="$E" EASYSEND_SKIP_DOWNLOADS=1 bash "$E/scripts/deploy.sh" 0.2.0 --yes >"$TMP/deploy.out" 2>&1 || rc=$?
check "deploy.sh exits 22 on an invalid DATA_PATH" 22 "$rc"
if grep -q 'does not exist' "$TMP/deploy.out"; then pass "deploy.sh explains the invalid DATA_PATH"; else fail "deploy.sh message: $(cat "$TMP/deploy.out")"; fi
check "deploy.sh changed nothing (APP_VERSION)" "APP_VERSION=0.1.0" "$(head -n 1 "$E/.env")"

# Backup/mount path selection: bind path when DATA_PATH is set, the Compose volume otherwise.
src_for() {
  EASYSEND_DIR="$E" PATH="$TMP/bin:$PATH" bash -c 'source "$1/scripts/lib/common.sh"; data_mount_source' _ "$E" 2>/dev/null
}
printf 'APP_VERSION=0.1.0\nDATA_PATH=%s\n' "$DATA_OK" >"$E/.env"
check "mount source is DATA_PATH when set" "$DATA_OK" "$(src_for)"
printf 'APP_VERSION=0.1.0\nDATA_PATH="%s"\n' "$DATA_OK" >"$E/.env"
check "mount source: quotes in .env are stripped" "$DATA_OK" "$(src_for)"
printf 'APP_VERSION=0.1.0\n' >"$E/.env"
check "mount source is the named volume otherwise" "proj_easysend-data" "$(src_for)"

# A release compose file that ignores DATA_PATH must be detected (rollback/deploy refuse to use it).
printf 'volumes:\n  - easysend-data:/data\n' >"$TMP/old-compose.yml"
printf 'volumes:\n  - ${DATA_PATH:-easysend-data}:/data\n' >"$TMP/new-compose.yml"
if (source "$E/scripts/lib/common.sh"; compose_supports_data_path "$TMP/old-compose.yml"); then fail "old compose detected as supporting DATA_PATH"; else pass "old compose lacks DATA_PATH support"; fi
if (source "$E/scripts/lib/common.sh"; compose_supports_data_path "$TMP/new-compose.yml"); then pass "new compose supports DATA_PATH"; else fail "new compose not detected"; fi

# A deploy that fails must undo only what it did. The stub keeps the api container id and what ran.
echo "deploy failures"
mkdir -p "$TMP/dbin"
cat >"$TMP/dbin/docker" <<'DOCKER'
#!/usr/bin/env bash
echo "$*" >>"$FAKE_DOCKER/calls"
case "$*" in
  *" pull "*) exit "${FAKE_PULL:-0}" ;;
  *" up -d"*)
    n="$(cat "$FAKE_DOCKER/ups" 2>/dev/null || echo 0)"
    echo $((n + 1)) >"$FAKE_DOCKER/ups"
    if ((n == 0)); then # the new version; later calls are the rollback
      [[ -z "${FAKE_NEW_API:-}" ]] || echo "$FAKE_NEW_API" >"$FAKE_DOCKER/api"
      exit 1
    fi
    ;;
  *" ps "*) cat "$FAKE_DOCKER/api" ;;
  "inspect "*) echo "${FAKE_STARTED:-2026-01-01T00:00:00Z}" ;;
  *backup-db.js*) echo manual-20260101T000000.sqlite ;;
  *" exec "*wget*) echo '{"status":"ok","db":"ok","version":"0.1.0"}' ;;
esac
exit 0
DOCKER
cp "$TMP/bin/curl" "$TMP/dbin/curl"
chmod +x "$TMP/dbin/docker"
export FAKE_DOCKER="$TMP/fake-docker"
deploy_case() { # runs a 0.1.0 -> 0.2.0 deploy; the FAKE_* variables choose the failure
  reset
  cp "$SRC/deploy.sh" "$E/scripts/"
  echo "services: {}" >"$E/docker-compose.yml"
  rm -rf "$FAKE_DOCKER"
  mkdir -p "$FAKE_DOCKER"
  echo old-api >"$FAKE_DOCKER/api"
  RC=0
  PATH="$TMP/dbin:$PATH" EASYSEND_DIR="$E" EASYSEND_SKIP_DOWNLOADS=1 bash "$E/scripts/deploy.sh" 0.2.0 --yes >"$TMP/deploy.out" 2>&1 || RC=$?
}
called() { if grep -q -- "$1" "$FAKE_DOCKER/calls"; then echo yes; else echo no; fi; }

FAKE_PULL=1 deploy_case
check "failed pull: exit 30" 30 "$RC"
check "failed pull: .env back to the running version" "APP_VERSION=0.1.0" "$(cat "$E/.env")"
check "failed pull: database not restored" no "$(called restore-db)"
check "failed pull: api not stopped" no "$(called 'stop api')"
check "failed pull: containers not recreated" no "$(called ' up -d')"

FAKE_NEW_API=new-api deploy_case
check "new api ran and failed: exit 30" 30 "$RC"
check "new api ran and failed: database restored" yes "$(called 'restore-db.js manual-20260101T000000.sqlite')"
check "new api ran and failed: .env restored" "APP_VERSION=0.1.0" "$(cat "$E/.env")"

deploy_case
check "api never replaced: exit 30" 30 "$RC"
check "api never replaced: database not restored" no "$(called restore-db)"

FAKE_NEW_API=new-api FAKE_STARTED=0001-01-01T00:00:00Z deploy_case
check "new api created but never started: database not restored" no "$(called restore-db)"

echo "full disk"
for tool in sed cp; do
  reset
  printf 'APP_VERSION=0.1.0\nAPP_SECRET_KEY=keep\n' >"$E/.env"
  rc=0
  # Called in an `if`, where `set -e` is off, like deploy.sh does; the tool writes a bit and fails.
  bash -c '
    set -Eeuo pipefail
    source "$1/scripts/lib/common.sh"
    EASYSEND_DIR="$1"
    eval "$2() { printf trunc; return 1; }"
    if set_env_var APP_VERSION 0.2.0; then exit 0; else exit 9; fi' _ "$E" "$tool" >/dev/null 2>&1 || rc=$?
  check "set_env_var reports a failing $tool" 9 "$rc"
  check "set_env_var with a failing $tool keeps .env" "APP_VERSION=0.1.0 APP_SECRET_KEY=keep" "$(tr '\n' ' ' <"$E/.env" | sed 's/ $//')"
  check "set_env_var with a failing $tool leaves no temp file" "" "$(find "$E" -maxdepth 1 -name '.env.*')"
done
echo original >"$E/dst"
echo new >"$E/src"
rc=0
bash -c '
  source "$1/scripts/lib/common.sh"
  cp() { printf trunc >"$2"; return 1; }
  if install_file "$1/src" "$1/dst" 644; then exit 0; else exit 9; fi' _ "$E" >/dev/null 2>&1 || rc=$?
check "install_file reports a failing cp" 9 "$rc"
check "install_file with a failing cp keeps the file" original "$(cat "$E/dst")"

echo
echo "passed: $PASS  failed: $FAIL  skipped: $SKIP"
((FAIL == 0))
