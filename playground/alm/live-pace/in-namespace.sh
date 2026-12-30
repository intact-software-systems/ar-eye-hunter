#!/bin/sh
# Playwright starts this in place of the browser; the namespace is named in PACE_NAMESPACE.
exec ip netns exec "$PACE_NAMESPACE" "$PACE_BROWSER" "$@"
