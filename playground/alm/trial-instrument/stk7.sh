S=/tmp/claude-0/s/453558355673/scratchpad; export REP=rep2; until grep -q ^done $S/stk6.out; do sleep 3; done
g(){ n=$1 c=$2 sh=$3; shift 3; [ -s $S/game/$n.json ] || bash $S/game3.sh $n $c TRIAL_SHARED=$sh TRIAL_BYTES=65536 "$@"; }
N=TRIAL_RULE=none; C="TRIAL_RULE=stickybackoff-all-ws TRIAL_BUSY_BYTES=8192 TRIAL_QUIET_MS=15000"; H="$C TRIAL_HOLD_MS=500"
for i in 1 2; do for st in 1000 3000; do g zs$st-none-$i 0 1 $N TRIAL_STALL_MS=$st; g zs$st-C-$i 0 1 $C TRIAL_STALL_MS=$st; g zs$st-H-$i 0 1 $H TRIAL_STALL_MS=$st; done
 g z100-H-$i 125000 1 $H; g z125-H-$i 156250 1 $H; done; echo done
