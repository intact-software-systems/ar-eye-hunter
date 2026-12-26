# usage: game.sh <name> <cap bytes/s, 0 none>
S=/tmp/claude-0/s/453558355673/scratchpad; mkdir -p $S/game; cd $S/${REP:-rep}
env "${@:3}" RALLAR_ARENA_FULL_STACK=1 RALLAR_AR_EYE_DIRECTOR_SEND_RATES=1 RALLAR_DIRECTOR_SEND_RATES_PLAYERS=${PLAYERS:-3} RALLAR_DIRECTOR_SEND_RATES_VIEWPORT=960x540 TRIAL_CAP=$2 TRIAL_OUT=$S/game/$1.json RALLAR_ARENA_API_PORT=18090 RALLAR_ARENA_SPA_PORT=5196 $S/n26 npx playwright test --config apps/ar-eye-hunter-v1/playwright.config.ts --project director-send-rates --trace off > $S/game/$1.log 2>&1; echo "$(date -u +%T) $1 exit $?"
