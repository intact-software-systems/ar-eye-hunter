import json,sys,collections as C
for n in sys.argv[1:]:
    d=json.load(open(f'game/{n}.json')); a=d['windowStartEpochMs']; W=(d['windowEndEpochMs']-a)//1000; print('==',n,'flips',[(round((t-a)/1000,1),m,x) for t,m,x,*_ in (d['log'] or {}).get('flips',[]) if t>=a-15000])
    seg=[(0,60,'cap'),(60,120,'free'),(120,180,'cap'),(180,240,'free')] if W>100 else [(0,60,'')]
    for z0,z1,l in seg:
        o=[]
        for kind in('live','event','presence'):
            off={};car=C.defaultdict(set); got={}
            for c in d['captures']:
                for f in c['frames']:
                    if f['kind']!=kind: continue
                    if f['pageIndex']==0 and f['direction']=='sent' and a+z0*1000<=f['atEpochMs']<a+z1*1000: off.setdefault(f['msgId'],f['atEpochMs']); car[f['msgId']].add(f['carrier'])
            for c in d['captures'][1:]:
                for f in c['frames']:
                    if f['direction']=='received' and f['msgId'] in off and f['kind']==kind: q=(f['pageIndex'],f['msgId']); got[q]=min(got.get(q,1e15),f['atEpochMs'])
            A=sorted(v-off[m] for (p,m),v in got.items()); due=2*len(off)
            late=[(m,v-off[m],round((off[m]-a)/1000)) for (p,m),v in got.items() if v-off[m]>1000]
            o.append(f"{kind} {100*sum(x<=1000 for x in A)/max(1,due):.0f}% med {A[len(A)//2] if A else 0} p95 {A[int(.95*len(A))] if A else 0} ws{100*sum('ws' in car[m] for m in off)/max(1,len(off)):.0f}%")
            if kind=='live' and late: o.append('late sent s '+str(sorted(C.Counter(x[2] for x in late).items())[:14]))
        print('  ',z0,l,' | '.join(o))
    b,e=d['usageAtStart'],d['usageAtEnd']; print('   late/gaps',[(u['edgeOrder']['lateDrops']-v['edgeOrder']['lateDrops'],u['edgeOrder']['gaps']-v['edgeOrder']['gaps']) for u,v in zip(e,b)])
