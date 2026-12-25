S=/tmp/claude-0/s/453558355673/scratchpad; o=$S/device
r(){ [ -s $o/$1.json ] && return; bash $S/one.sh $1 good $4 1 TRIAL_RATE=$2 TRIAL_PLAYER=$5 TRIAL_OUT=$o/$1.json RALLAR_BLACK_BOX_ALM_SEVERE_BAD_MS=$3 TRIAL_NO_PRESS=1 TRIAL_NO_CELLS=1; rm -rf $o/$1/recorder; }
r c1-rtc-c 1 60000 rtc subscriber; r c1-ws-c 1 60000 ws subscriber
r r20-rtc-publisher-3 20 150000 rtc publisher
f=rtc-with-ws-fallback; for p in subscriber publisher; do r r4-$f-$p-3 4 60000 $f $p; r r20-$f-$p-3 20 150000 $f $p; done
for k in rtc ws; do for p in subscriber publisher; do r r20-$k-$p-1 20 150000 $k $p; done; done
r c1-rtc-d 1 60000 rtc subscriber; r c1-ws-d 1 60000 ws subscriber
echo done
