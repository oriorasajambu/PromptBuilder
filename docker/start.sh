#!/bin/sh
# Starts as root only to take over the upload folder, which the hosting provider may create as root.
# The app itself never runs as root.
set -e
if [ "$(id -u)" = 0 ]; then
  mkdir -p "$UPLOAD_DIR"
  chown node:node "$UPLOAD_DIR" || echo "Could not change the owner of $UPLOAD_DIR" >&2
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
