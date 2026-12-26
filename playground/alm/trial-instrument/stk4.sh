S=/tmp/claude-0/s/453558355673/scratchpad; export REP=rep2
g(){ n=$1 c=$2 sh=$3; shift 3; [ -s $S/game/$n.json ] || bash $S/game3.sh $n $c TRIAL_SHARED=$sh TRIAL_BYTES=65536 "$@"; }
W="TRIAL_WINDOW_MS=240000 TRIAL_PLAN=60:0/120:125000/180:0"; B="TRIAL_RULE=stickybackoff-all-ws TRIAL_BUSY_BYTES=8192"; L=TRIAL_RULE=sticky-all-ws; A=TRIAL_RULE=server-all-ws; N=TRIAL_RULE=none
for i in 1 2; do
 for c in 100:125000 125:156250; do k=k${c%%:*} b=${c##*:}; g $k-none-$i $b 1 $N; g $k-lit-$i $b 1 $L; g $k-bo-$i $b 1 $B; g $k-server-$i $b 1 $A; done
 g cg-none-$i 125000 1 $W $N; g cg-lit-$i 125000 1 $W $L; g cg-bo-$i 125000 1 $W $B
 g k0-none-$i 0 1 $N; g k0-lit-$i 0 1 $L; g k0-bo-$i 0 1 $B; g k0-server-$i 0 1 $A
 g w-none-$i 30000 ws $N; g w-lit-$i 30000 ws $L; g w-server-$i 30000 ws $A
 g k100-refonce-$i 125000 1 $N TRIAL_LESS=ref-once; g k125-refonce-$i 156250 1 $N TRIAL_LESS=ref-once
 g k100-litref-$i 125000 1 $L TRIAL_LESS=ref; g k125-litref-$i 156250 1 $L TRIAL_LESS=ref
done
g cg-litref-1 125000 1 $W $L TRIAL_LESS=ref; g cg-server-1 125000 1 $W $A
export PLAYERS=6; g six0-none-1 0 1 $N; g six0-server-1 0 1 $A; g six0-lit-1 0 1 $L
echo done
