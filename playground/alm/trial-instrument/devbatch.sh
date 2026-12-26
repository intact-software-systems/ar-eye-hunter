S=/tmp/claude-0/s/453558355673/scratchpad; o=$S/device
run(){ # rate badms rep carrier player
 n=r$1-$4-$5-$3; [ -s $o/$n.json ] && return
 bash $S/one.sh $n good $4 1 TRIAL_RATE=$1 TRIAL_PLAYER=$5 TRIAL_OUT=$o/$n.json RALLAR_BLACK_BOX_ALM_SEVERE_BAD_MS=$2 TRIAL_NO_PRESS=1 TRIAL_NO_CELLS=1; rm -rf $o/$n/recorder; }
for i in 1 2 3; do for k in ws rtc rtc-with-ws-fallback; do for p in subscriber publisher; do run 4 60000 $i $k $p; [ $i = 1 ] && [ $k != rtc-with-ws-fallback ] || run 20 150000 $i $k $p; done; done; done
echo done
