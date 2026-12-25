S=/tmp/claude-0/s/453558355673/scratchpad; o=$S/device; F=/tmp/claude-0/-home-user-ar-eye-hunter/b8d85f1d-ca0a-508e-a941-c3b9852a7252/tasks/bbdm2jnb1.output
r(){ bash $S/one.sh $1 good $4 1 TRIAL_RATE=$2 TRIAL_PLAYER=$5 TRIAL_OUT=$o/$1.json RALLAR_BLACK_BOX_ALM_SEVERE_BAD_MS=$3 TRIAL_NO_PRESS=1 TRIAL_NO_CELLS=1; rm -rf $o/$1/recorder; }
r c1-rtc-a 1 60000 rtc subscriber; r c1-ws-a 1 60000 ws subscriber
until grep -q ^done $F; do sleep 5; done
for k in rtc ws; do for p in subscriber publisher; do r r20-$k-$p-1 20 150000 $k $p; done; done
r c1-rtc-b 1 60000 rtc subscriber; r c1-ws-b 1 60000 ws subscriber
echo done2
