#!/usr/bin/env bash
# Encrypts what comes in, so that only the holder of the key can read it:
#   RESULT_CERTIFICATE=<certificate, DER in base64> encrypt-result.sh <file to write>
set -euo pipefail

certificate="$(mktemp)"
trap 'rm -f "$certificate"' EXIT
base64 -d <<<"$RESULT_CERTIFICATE" | openssl x509 -inform DER -out "$certificate"
openssl cms -encrypt -aes-256-cbc -binary -outform DER -out "$1" "$certificate"
