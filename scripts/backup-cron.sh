#!/bin/sh
set -eu
cd /app
exec node dist/server/backup/backup-service-cli.js
