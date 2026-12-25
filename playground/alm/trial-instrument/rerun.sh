S=/tmp/claude-0/s/453558355673/scratchpad; o=$S/device; n=r20-rtc-with-ws-fallback-publisher-2
bash $S/one.sh $n good rtc-with-ws-fallback 1 TRIAL_RATE=20 TRIAL_PLAYER=publisher TRIAL_OUT=$o/$n.json RALLAR_BLACK_BOX_ALM_SEVERE_BAD_MS=150000 TRIAL_NO_PRESS=1 TRIAL_NO_CELLS=1; rm -rf $o/$n/recorder
