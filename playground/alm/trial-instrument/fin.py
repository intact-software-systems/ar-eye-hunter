import json,sys,glob,collections as C
def seg(n,z0,z1):
    d=json.load(open(f'game/{n}.json')); a=d['windowStartEpochMs']; r={}
    for kind in('live','event','presence','snapshot'):
        off={}; got={}; ws=set()
        for c in d['captures']:
            for f in c['frames']:
                if f['kind']==kind and f['pageIndex']==0 and f['direction']=='sent' and a+z0*1000<=f['atEpochMs']<a+z1*1000:
                    off.setdefault(f['msgId'],f['atEpochMs']); 
                    if f['carrier']=='ws': ws.add(f['msgId'])
        for c in d['captures'][1:]:
            for f in c['frames']:
                if f['direction']=='received' and f['kind']==kind and f['msgId'] in off: q=(f['pageIndex'],f['msgId']); got[q]=min(got.get(q,1e15),f['atEpochMs'])
        P=len(d['captures'])-1; per=[]; ag=[]
        for p in range(1,P+1):
            A=[v-off[m] for (q,m),v in got.items() if q==p]; ag+=A; per.append(100*sum(x<=1000 for x in A)/max(1,len(off)))
        ag.sort(); 
        # overtaken: arrival order against send order, per page
        ov=0
        for p in range(1,P+1):
            hi=0
            for v,m in sorted((v,m) for (q,m),v in got.items() if q==p):
                if off[m]<hi: ov+=1
                hi=max(hi,off[m])
        r[kind]=(per,ag,100*len(ws)/max(1,len(off)),ov,len(off))
    u,b=d['usageAtEnd'],d['usageAtStart']; late=sum(x['edgeOrder']['lateDrops']-y['edgeOrder']['lateDrops'] for x,y in zip(u,b)); 
    fl=[(round((x[0]-a)/1000,1),x[1]) for x in (d['log'] or {}).get('flips',[]) if a-15000<=x[0]<=d['windowEndEpochMs']]
    return r,late,fl
def show(name,ns,z0=0,z1=60):
    X=[seg(n,z0,z1) for n in ns]; o=[]
    for k in('live','event','presence','snapshot'):
        pp=[p for x in X for p in x[0][k][0]]; ag=sorted(a for x in X for a in x[0][k][1]); 
        o.append(f"{k} {min(pp):.0f}-{max(pp):.0f}% med {ag[len(ag)//2]/1000 if ag else 0:.2f} p95 {ag[int(.95*len(ag))]/1000 if ag else 0:.2f} ws{[round(x[0][k][2]) for x in X]} overtaken{[x[0][k][3] for x in X]}")
    print(f'{name} {z0}-{z1} n{len(ns)}\n    '+'\n    '.join(o)+f"\n    late events dropped{[x[1] for x in X]} flips{[len(x[2]) for x in X]} {[x[2][:4] for x in X]}")
G=C.defaultdict(list)
for f in sorted(glob.glob('game/k*-*.json')+glob.glob('game/cg-*.json')+glob.glob('game/w-*.json')+glob.glob('game/six*.json')):
    n=f[5:-5]; 
    if n[:3] in('k0-','k10','k12','cg-','w-n','w-l','w-s','six'): G[n.rsplit('-',1)[0]].append(n)
for g,ns in G.items():
    if g.startswith('cg'): [show(g,ns,a,a+60) for a in(0,60,120,180)]
    else: show(g,ns)
