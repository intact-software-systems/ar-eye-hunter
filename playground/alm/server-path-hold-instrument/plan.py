# The ordered list of runs: rows in order of what they decide, five seeds each, the ways of a seed in a row.
import json
S='/tmp/claude-0/s/453558355673/scratchpad'
ORD={1:[[0]]*5,2:[[0,1],[1,0]]*2+[[0,1]],3:[[0,1,2],[2,1,0],[1,2,0],[0,2,1],[2,0,1]],4:[[0,1,2,3],[3,2,1,0],[1,3,0,2],[2,0,3,1],[0,3,2,1]],5:[[0,1,2,3,4],[4,3,2,1,0],[2,0,4,1,3],[3,1,4,0,2],[1,4,0,3,2]]}
CAP={'bytesPerSecond':48000}; L2={'loss':.02}; L5={'loss':.05}
B=lambda **k:('bench',k); G=lambda cap,*e:('game',(cap,*e))
ROWS=[('C1n3','AHSW',B(up=CAP)),('E1c100','AHSWR',G(125000)),('G1n3','AHW',B()),('C6n3','AHW',B(badReceiver={'bytesPerSecond':32000})),
 ('C3cap2','AHW',B(up={**CAP,**L2},down=L2)),('C3nocap5','AHW',B(up=L5,down=L5)),('E1c125','AHSWR',G(156250)),('C5','AH',B(up={'bytesPerSecond':8400})),
 ('C7','AH',B(up=CAP,cut=[30000,60000])),('G2','AH',B(stall=[3000,20000])),('E0','AH',G(0)),('E0stall','AH',G(0,'TRIAL_STALL_MS=3000')),
 ('C1n7','AHW',B(players=7,up=CAP)),('C6n7','AHW',B(players=7,badReceiver={'bytesPerSecond':32000})),('C4','AHS',B(up=CAP,freeMs=150000)),('C1n2','AH',B(players=2,up=CAP)),
 ('G1n7','AW',B(players=7)),('G1n15','AW',B(players=15,isolated=False)),('G1n30','AW',B(players=30,isolated=False))]
def runs():
    for row,ways,(kind,k) in ROWS:
        for seed in range(1,6):
            for i in ORD[len(ways)][seed-1]:
                w=ways[i]; out=f'{row}-{w}-{seed}'
                if kind=='game': yield 'game',out,[f'{S}/bench/game.sh',out,f'arm{w}',str(k[0]),*k[1:]]
                else: yield 'bench',out,[f'{S}/bench/one.sh',json.dumps(dict(out=out,arm=w,tree=f"{S}/arm{'A' if w=='W' else w}",serverTree=f'{S}/armA',seed=seed,**k))]
if __name__=='__main__': r=list(runs()); print(len(r)); print([x[1] for x in r[:12]])
