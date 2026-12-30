#!/bin/sh
# Playwright starts this in place of the browser; the namespace is named in TRIAL_NAMESPACE.
exec ip netns exec "$TRIAL_NAMESPACE" "$TRIAL_BROWSER" "$@"
