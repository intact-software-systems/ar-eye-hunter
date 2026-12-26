#!/bin/bash
# game.sh <out> <arm tree> <cap bytes/s, 0 none> [VAR=value...]
S=/tmp/claude-0/s/453558355673/scratchpad; mkdir -p $S/bench/gout; cd $S/$2
env "${@:4}" RALLAR_ARENA_FULL_STACK=1 RALLAR_AR_EYE_DIRECTOR_SEND_RATES=1 RALLAR_DIRECTOR_SEND_RATES_PLAYERS=3 RALLAR_DIRECTOR_SEND_RATES_VIEWPORT=960x540 TRIAL_SHARED=1 TRIAL_CAP=$3 TRIAL_OUT=$S/bench/gout/$1.json RALLAR_ARENA_API_PORT=18090 RALLAR_ARENA_SPA_PORT=5196 $S/tools/n26 npx playwright test --config apps/ar-eye-hunter-v1/playwright.config.ts --project director-send-rates --trace off > $S/bench/gout/$1.log 2>&1; echo "$1 exit $?"
