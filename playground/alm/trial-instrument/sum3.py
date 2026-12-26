import json,sys,collections as C
# pooled over both players and the runs of one variant: on time within 1 s and 1.2 s, median age, by carrier, on time per second
def load(n):
    d=json.load(open(f'game/{n}.json')); a,z=d['windowStartEpochMs'],d['windowEndEpochMs']; off={}; got={}; car={}; sentc=C.Counter()
    for c in d['captures']:
        for f in c['frames']:
            k=(f['kind'],f['msgId'])
            if f['pageIndex']==0 and f['direction']=='sent' and a<=f['atEpochMs']<z: off.setdefault(k,f['atEpochMs']); car.setdefault(k,set()).add(f['carrier'])
    for c in d['captures'][1:]:
        for f in c['frames']:
            k=(f['kind'],f['msgId'])
            if f['direction']=='received' and k in off:
                q=(f['pageIndex'],)+k; 
                if q not in got or f['atEpochMs']<got[q][0]: got[q]=(f['atEpochMs'],f['carrier'])
    return off,got,car,d
for g in sys.argv[1:]:
    names=g.split(','); out=[]
    for kind in('live','event','snapshot','presence'):
        S1=[];S2=[];PS=[];ages=[];by=C.defaultdict(lambda:[0,0]);ws=0;N=0
        for n in names:
            off,got,car,d=load(n); K=[k for k in off if k[0]==kind]; N+=len(K); ws+=sum('ws' in car[k] for k in K)
            for p in(1,2):
                A=[got[(p,)+k][0]-off[k] for k in K if (p,)+k in got]; ages+=A
                if K: S1.append(100*sum(x<=1000 for x in A)/len(K)); S2.append(100*sum(x<=1200 for x in A)/len(K)); PS.append(sum(x<=1000 for x in A)/60)
        ages.sort()
        if S1: out.append(f'{kind} n{N} ws{100*ws/N:.0f}% 1s {min(S1):.0f}-{max(S1):.0f} 1.2s {min(S2):.0f}-{max(S2):.0f} med {ages[len(ages)//2]/1000:.2f} ontime/s {min(PS):.1f}-{max(PS):.1f}')
    up=[round(sum(v['released']['bytes'] for k,v in load(n)[3]['links'] if k.startswith('p0'))/6e4) for n in names]; w=[round(sum(v['released']['bytes'] for k,v in load(n)[3]['ws'] if 'client>up' in k)/6e4,1) for n in names]
    print(names[0],'uplink p2p',up,'ws',w,'kB/s\n   ','\n    '.join(out))
