S=/tmp/claude-0/s/453558355673/scratchpad; export REP=rep2
g(){ n=$1 c=$2 sh=$3; shift 3; [ -s $S/game/$n.json ] || bash $S/game3.sh $n $c TRIAL_SHARED=$sh TRIAL_BYTES=65536 "$@"; }
N=TRIAL_RULE=none; A=TRIAL_RULE=server-all-ws; B="TRIAL_RULE=sticky-all-ws TRIAL_BUSY_BYTES=8192 TRIAL_QUIET_MS=15000"; C="TRIAL_RULE=stickybackoff-all-ws TRIAL_BUSY_BYTES=8192 TRIAL_QUIET_MS=15000"
L="TRIAL_WINDOW_MS=240000 TRIAL_PLAN=120:0"; P=TRIAL_NET=100:300:0.05
g z125-none-1 156250 1 $N
for i in 1 2; do g zcg-B-$i 125000 1 $L $B; g zcg-C-$i 125000 1 $L $C; done
for i in 1 2; do
 g zb30-none-$i 125000 both TRIAL_WS=30000:400 $N; g zb30-C-$i 125000 both TRIAL_WS=30000:400 $C
 g zb4-none-$i 125000 both TRIAL_WS=4000:800 $N; g zb4-C-$i 125000 both TRIAL_WS=4000:800 $C
 for c in 100:125000 125:156250; do k=z${c%%:*} b=${c##*:}; g $k-none-$i $b 1 $N; g $k-C-$i $b 1 $C; g $k-server-$i $b 1 $A; done
 g zl100-none-$i 125000 1 $P $N; g zl100-C-$i 125000 1 $P $C; g zl0-none-$i 0 1 $P $N; g zl0-C-$i 0 1 $P $C
 g zg-none-$i 30000 1 TRIAL_WEAK=1 $N; g zg-C-$i 30000 1 TRIAL_WEAK=1 $C
done; echo done
