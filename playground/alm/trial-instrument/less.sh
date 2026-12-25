S=/tmp/claude-0/s/453558355673/scratchpad; export REP=rep2; X="TRIAL_SHARED=1"
g(){ [ -s $S/game/$1.json ] || bash $S/game2.sh $1 $2 $X TRIAL_LESS=$3; }
until [ -s $S/rerun.out ]; do sleep 3; done
g n0-none-1 0 none
for v in ref once-half all; do t=$v; [ $v = all ] && t=ref-once-half; g n0-$v-1 0 $t; done
for i in 1 2; do for c in 100:125000 125:156250; do for v in none once-half ref all; do t=$v; [ $v = all ] && t=ref-once-half; g n${c%%:*}-$v-$i ${c##*:} $t; done; done; done
g n0-none-2 0 none
echo done
