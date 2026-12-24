#!/usr/bin/env bash
# Prints the SHA256SUMS of the files that deploy.sh downloads from a release tag. Run by the release
# workflow, not on the server.
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib/common.sh
source "$SCRIPT_DIR/lib/common.sh"

cd "$SCRIPT_DIR/.."
sha256sum --text docker-compose.yml "${SCRIPT_FILES[@]}"
