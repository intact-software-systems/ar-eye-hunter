S=/tmp/claude-0/s/453558355673/scratchpad; X="TRIAL_SHARED=1"
for i in 1 2; do
 for r in fixed-drop fixed-ws rate-drop rate-ws none; do [ $r$i = none1 ] && continue; bash $S/game.sh r100-$r-$i 125000 $X TRIAL_RULE=$r TRIAL_BYTES=16384; done
done
echo done
