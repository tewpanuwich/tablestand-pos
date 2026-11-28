#!/bin/sh
# Nightly database backup. None of the free hosting options back up your data, so this is your safety net.
# Cron (on the server):  15 3 * * *  cd /path/to/tablestand-pos && ./deploy/backup.sh >> backup.log 2>&1
# Off-site copy: install rclone, run `rclone config` once to add a Google Drive remote named "gdrive".
set -eu
mkdir -p backups
FILE="backups/tablestand-$(date +%Y%m%d-%H%M).sql.gz"
docker compose exec -T db pg_dump -U tablestand -d tablestand --no-owner | gzip > "$FILE"
echo "Saved $FILE ($(du -h "$FILE" | cut -f1))"
if command -v rclone >/dev/null 2>&1; then rclone copy "$FILE" gdrive:tablestand-backups && echo "Copied to Google Drive"; fi
find backups -name 'tablestand-*.sql.gz' -mtime +30 -delete   # keep 30 days locally
