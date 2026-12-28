import json,glob,statistics as st,sys
def read(f):
    d=json.load(open(f)); b0,b1=d['badStartedAt'],d['badEndedAt']; w=d['run']['weak'][0]; names=d['names']; L={'live':1000,'notification':30000,'command':30000}
    away=0; since=None
    for t,k,_ in d['logs'][w]['lifecycle']:
        if k=='app-away' and since is None: since=t
        if k=='app-back' and since is not None: away+=max(0,min(t,b1)-max(since,b0)); since=None
    if since is not None: away+=max(0,b1-max(since,b0))
    arr={}
    for r,l in enumerate(d['logs']):
        for k,fr,seq,_,at,_c in l['arrivals']: key=(k,fr,seq,r); arr[key]=min(at,arr.get(key,9e18))
    c={}
    for s,l in enumerate(d['logs']):
        for k,seq,due,at,h in l['sends']:
            if not b0<=due<b1: continue
            for r in range(len(names)):
                if r==s: continue
                g=k+('/weak' if w in (s,r) else '/healthy'); x=c.setdefault(g,[0,0]); x[0]+=1; x[1]+=arr.get((k,names[s],seq,r),9e18)-due<=L[k]
    late=sum(1 for l in d['logs'] for k,fr,seq,sent,at,_c in l['arrivals'] if at-sent>L[k]+50)
    untrue=sum(x[1] for l in d['logs'] for x in l['clockClaims'])
    n=len(names)
    return dict(inroom=100*(1-away/(b1-b0)),lost=sum(k=='disconnected' and b0<=t<b1 for t,k,_ in d['logs'][w]['lifecycle']),cpu=100*d['processorBusy'],peers=min(d['readyPeers']),late=late,untrue=untrue,closed=next((round((t-b0)/1000,1) for t,k,_ in d['logs'][w]['lifecycle'] if k in('close','disconnected') and t>b0),None),**{k:100*v[1]/v[0] for k,v in c.items()})
if __name__=='__main__':
    for tag in sys.argv[1:]:
        for c in ('ws','rtc-with-ws-fallback','rtc'):
            R={a:{f.split(tag)[-1]:read(f) for f in glob.glob(f'runs/online/{a}-{c}-{tag}[0-9].json')} for a in ('A','K2')}; ks=sorted(set(R['A'])&set(R['K2']))
            if not ks: continue
            print(f'\n## {tag} {c} pairs {len(ks)}; cpu max',round(max(r['cpu'] for a in R.values() for r in a.values())),'missing peers',[r['peers'] for a in R.values() for r in a.values()],'closed',{a:[r['closed'] for r in R[a].values()] for a in R})
            for m in ('inroom','lost','command/weak','notification/weak','live/weak','command/healthy','live/healthy','late','untrue'):
                A=[R['A'][k][m] for k in ks]; K=[R['K2'][k][m] for k in ks]; D=[y-x for x,y in zip(A,K)]
                h=2.78*st.stdev(D)/len(D)**.5 if len(D)==5 else float('nan')
                print(f'  {m:20} A {min(A):6.1f}..{max(A):6.1f}  K2 {min(K):6.1f}..{max(K):6.1f}  diff {st.mean(D):+6.1f} ± {h:.1f}')
