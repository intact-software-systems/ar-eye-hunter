#!/bin/sh
# Playwright starts this in place of the browser; the namespace is named in SHED_NAMESPACE.
exec ip netns exec "$SHED_NAMESPACE" "$SHED_BROWSER" "$@"
