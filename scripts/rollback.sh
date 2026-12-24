#!/usr/bin/env bash
# Goes back to the version that was running before the last deploy.
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "$SCRIPT_DIR/lib/common.sh"

usage() {
  cat <<'USAGE'
Usage: scripts/rollback.sh [--keep-db] [--yes]

Restores the previous version recorded in .deploy/ together with its docker-compose.yml, the
scripts saved by the last deploy (.deploy/previous-scripts/, if any) and,
unless --keep-db is given, the database backup taken by the last deploy.

WARNING: restoring the database discards everything written since that deploy (new transfers,
users, settings). The database as it is now is saved first as app-pre-restore-<time>.sqlite in
the backups directory of the data volume. With --keep-db the data stays, but an older version
may not understand a database migrated by a newer one.

Options:
  --keep-db   do not touch the database
  --yes       do not ask for confirmation
  -h, --help

Environment: EASYSEND_DIR, DEPLOY_WAIT_TIMEOUT (see deploy.sh).
USAGE
}

main() {
  local keep_db=0
  while (($#)); do
    case "$1" in
      -h | --help) usage; exit 0 ;;
      --keep-db) keep_db=1 ;;
      --yes | -y) ASSUME_YES=1 ;;
      *) usage >&2; die "Unknown option: $1" ;;
    esac
    shift
  done

  init_env
  check_docker
  check_env_file
  check_data_path || die_code "$EXIT_DATA_PATH" "Fix DATA_PATH in .env first. Nothing was changed."
  acquire_lock

  local current previous backup
  current="$(state_get current-version)"
  [[ -n "$current" ]] || current="$(get_env_var APP_VERSION)"
  previous="$(state_get previous-version)"
  backup="$(state_get last-backup)"
  [[ -n "$previous" ]] || die "No previous version recorded in $DEPLOY_DIR: nothing to roll back to."
  [[ -f "$DEPLOY_DIR/previous-compose.yml" ]] || die "The saved previous-compose.yml is missing."

  log "Current version : ${current:-unknown}"
  log "Previous version: $previous"
  if ((keep_db)); then
    log "Database        : kept as it is (--keep-db)"
  elif [[ -n "$backup" ]]; then
    log "Database        : will be restored from backup $backup"
    warn "Data written since that backup will be lost."
  else
    warn "No database backup is recorded for the last deploy: the database will be kept as it is."
    keep_db=1
  fi
  # Checked before anything changes: only the newest 10 manual backups are kept.
  if ((!keep_db)); then
    local backup_state
    backup_state="$(data_file_state "$backup")" || die "Could not check the backup $backup. Nothing was changed."
    [[ "$backup_state" == present ]] ||
      die "The backup $backup is no longer there. Nothing was changed. To go back without restoring the database: --keep-db."
  fi
  confirm "Roll back to $previous?" || die "Aborted."

  if [[ -n "$(data_path)" ]] && ! compose_supports_data_path "$DEPLOY_DIR/previous-compose.yml"; then
    die "Cannot roll back to $previous: that release ignores DATA_PATH and would start on an empty volume. Your data is untouched in $(data_path)."
  fi
  cp -f "$EASYSEND_DIR/docker-compose.yml" "$DEPLOY_DIR/compose-before.yml"
  install_file "$DEPLOY_DIR/previous-compose.yml" "$EASYSEND_DIR/docker-compose.yml" 644 || die "Nothing was changed."
  if ! set_env_var APP_VERSION "$previous"; then
    install_file "$DEPLOY_DIR/compose-before.yml" "$EASYSEND_DIR/docker-compose.yml" 644 || true
    die "Rollback aborted before touching the running stack."
  fi

  log "Stopping the api..."
  dc stop api
  if ((! keep_db)); then
    log "Restoring database backup $backup..."
    dc run --rm --no-deps -T api node dist/cli/restore-db.js "$backup" ||
      die "Database restore failed. The files of the left-over version are in place; fix the problem and rerun."
  fi

  log "Starting $previous..."
  dc pull --quiet || warn "Could not pull images: using the ones already on disk."
  dc up -d --wait --wait-timeout "${DEPLOY_WAIT_TIMEOUT:-180}" --remove-orphans ||
    die "Stack did not become healthy. Check 'docker compose ps' and 'docker compose logs'."
  wait_healthy "$previous" 30 || die "/health does not report $previous."

  # Swap, so that `deploy.sh <newer>` or another rollback behave sensibly.
  if [[ -n "$current" ]]; then
    state_set previous-version "$current"
    cp -f "$DEPLOY_DIR/compose-before.yml" "$DEPLOY_DIR/previous-compose.yml"
  fi
  state_set current-version "$previous"
  state_set last-backup ""

  # Put the scripts of the previous release back too (atomic renames, so this very script keeps
  # running from its old inode). The scripts we leave become the new "previous" ones.
  if [[ -d "$DEPLOY_DIR/previous-scripts" ]]; then
    if snapshot_scripts "$DEPLOY_DIR/scripts-before" &&
      install_scripts_from "$DEPLOY_DIR/previous-scripts"; then
      rm -rf "$DEPLOY_DIR/previous-scripts"
      mv "$DEPLOY_DIR/scripts-before" "$DEPLOY_DIR/previous-scripts"
      ok "Scripts restored to the previous release's."
    else
      warn "Could not restore the previous scripts (the rollback itself succeeded): see .deploy/previous-scripts/."
    fi
  fi
  history_add "rollback ${current:-unknown} -> $previous ok db=$((keep_db)) backup=${backup:-none}"
  ok "EasySend $previous is running again."
}

main "$@"
