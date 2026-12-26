import json,sys
for n in sys.argv[1:]:
    d=json.load(open(f'game/{n}.json')); M=d['marks']; T=(d['windowEndEpochMs']-d['windowStartEpochMs'])/1000
    b=[m for m in M if m[0]=='window-start'][0][1]; e=[m for m in M if m[0]=='window-end'][0][1]
    def tot(x,i,dr): return sum(v for k,v in x['ws'][i] if k==dr)
    P=len(e['ws']); i=[(tot(e,k,'client>upstream')-tot(b,k,'client>upstream'))/T/1000 for k in range(P)]; o=[(tot(e,k,'upstream>client')-tot(b,k,'upstream>client'))/T/1000 for k in range(P)]
    pb={k:v for k,_,v,_ in b['p2p']}; pr=[0]*P; up=0
    for k,_,v,_ in e['p2p']:
        dst=int(k.split('>p')[1].split('#')[0]); src=int(k[1:].split('>')[0]); x=(v-pb.get(k,0))/T/1000; pr[dst]+=x; up+=x if src==0 else 0
    f=lambda l:'/'.join('%.1f'%x for x in l)
    print(f"{n:16s} server in {f(i)} (sum {sum(i):.1f}) out {f(o)} (sum {sum(o):.1f}) | received p2p {f(pr)} | director up p2p {up:.0f}")
