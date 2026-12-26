S=/tmp/claude-0/s/453558355673/scratchpad; export REP=rep2; X="TRIAL_SHARED=1"
until grep -q ^alldone $S/chk.out; do sleep 3; done
g(){ [ -s $S/game/$1.json ] || bash $S/game2.sh $1 $2 $X TRIAL_RULE=$3 TRIAL_BYTES=16384; }
for i in 1 2; do for c in 100:125000 125:156250; do g n${c%%:*}-fixedall-$i ${c##*:} fixed-all-ws; g n${c%%:*}-alwaysall-$i ${c##*:} always-all-ws; done; done
g n0-alwaysall-1 0 always-all-ws; echo done
