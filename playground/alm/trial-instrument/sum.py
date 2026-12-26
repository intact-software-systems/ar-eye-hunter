import json,sys,glob,collections as C
print('%-22s %-9s %-13s %-13s %-13s %-13s %-13s %s'%('run','live n','live<1s','pose lane<1s','event<1s','intent<1s','snap<1s','live med/p95 age; gap p95; kB/s p2p,ws; log'))
for n in sys.argv[1:]:
    d=json.load(open(f'game/{n}.json')); a,z=d['windowStartEpochMs'],d['windowEndEpochMs']; T=(z-a)/1000
    F=[f for c in d['captures'] for f in c['frames']]
    def share(kind,snds):
        o=[]; ages=[]; gaps=[]; N=0
        for s in snds:
            off={}
            for f in F:
                if f['pageIndex']==s and f['direction']=='sent' and f['kind']==kind and a<=f['atEpochMs']<z: off.setdefault(f['msgId'],f['atEpochMs'])
            for r in ([1,2] if s==0 else [0]):
                g={}
                for f in F:
                    if f['pageIndex']==r and f['direction']=='received' and f['msgId'] in off and f['kind']==kind: g[f['msgId']]=min(g.get(f['msgId'],1e15),f['atEpochMs'])
                ag=[g[m]-off[m] for m in g]; ages+=ag; N=max(N,len(off))
                o.append(100*sum(x<=1000 for x in ag)/max(1,len(off)))
                # age of the newest shown position, sampled every 100 ms
                ev=sorted((g[m],off[m]) for m in g if g[m]-off[m]<=1000); best=0; i=0
                for t in range(a+3000,z,100):
                    while i<len(ev) and ev[i][0]<=t: best=max(best,ev[i][1]); i+=1
                    gaps.append(t-best if best else 9999)
        ages.sort(); gaps.sort()
        return '/'.join('%.0f'%x for x in o),N,(ages[len(ages)//2],ages[int(.95*len(ages))]) if ages else None,(gaps[len(gaps)//2],gaps[int(.95*len(gaps))])
    L=share('live',[0]); up=sum(v['released']['bytes'] for k,v in d['links'] if k.startswith('p0>'))/T/1000 if d.get('links') else 0; ws=sum(v['released']['bytes'] for k,v in d.get('ws',[]) if 'client>up' in k)/T/1000
    print('%-22s %-9s %-13s %-13s %-13s %-13s %-13s'%(n,L[1],L[0],share('presence',[0])[0],share('event',[0])[0],share('intent',[1,2])[0],share('snapshot',[0])[0]),'age',L[2],'shown',L[3],'%.0f,%.1f'%(up,ws),d.get('log'))
