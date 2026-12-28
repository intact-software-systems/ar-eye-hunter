#!/bin/sh
# Playwright starts this in place of the browser; the namespace is named in ROOM_NAMESPACE.
exec ip netns exec "$ROOM_NAMESPACE" "$ROOM_BROWSER" "$@"
