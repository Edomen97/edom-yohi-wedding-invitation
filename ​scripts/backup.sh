#!/usr/bin/env bash
# Creates a timestamped logical backup of the Neon database.
# Requires pg_dump whose major version matches your Neon server (check in the Neon console).
# Usage: DATABASE_URL="postgresql://..." ./scripts/backup.sh
set -euo pipefail
: "${DATABASE_URL:?Set DATABASE_URL to your Neon connection string}"
mkdir -p backups
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="backups/edom-yohi-${STAMP}.dump"
pg_dump "$DATABASE_URL" --format=custom --no-owner --no-acl --file "$OUT"
echo "Backup written: $OUT"
echo "Verify the list of tables with: pg_restore --list \"$OUT\" | head -50"