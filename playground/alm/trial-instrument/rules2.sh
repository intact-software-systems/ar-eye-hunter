S=/tmp/claude-0/s/453558355673/scratchpad; X="TRIAL_SHARED=1"
bash $S/game.sh r125-none-2 156250 $X TRIAL_RULE=none
for i in 1 2; do for r in fixed-ws rate-drop fixed-drop; do bash $S/game.sh r125-$r-$i 156250 $X TRIAL_RULE=$r TRIAL_BYTES=16384; done; done
for i in 1 2; do bash $S/game.sh r250-none-$i 312500 $X TRIAL_RULE=none; done
echo done
