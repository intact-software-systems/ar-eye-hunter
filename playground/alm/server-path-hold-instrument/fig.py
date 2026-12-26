import json,sys,collections
def fig(path):
    d=json.load(open(path)); r=d['records']; m=d['mark']; n=len(r); out={'busy':round(d['busy'],2),'crashes':len(d['crashes']),'deg':d['degree'][d['weak']]}
    arr=[collections.defaultdict(list) for _ in r]
    for i,x in enumerate(r):
        for k,t,w in x.get('arrivals',[]): arr[i][k].append((t,w))
    lay=d['layout']; ids=d['ids']; W=ids[d['weak']]; O=ids[d['other']] if d['other']>=0 else None
    # recipients the other publisher reaches only through the weak one
    seen={O,W}; q=[O] if O else []
    while q:
        a=q.pop()
        for b in lay.get(a,[]):
            if b not in seen: seen.add(b); q.append(b)
    behind=[i for i,x in enumerate(ids) if x not in seen]
    def share(p,kind,a,b,limit,rec=None):
        rec=[i for i in range(n) if i!=p] if rec is None else [i for i in rec if i!=p]
        due=ok=0; ages=[]; ws=0; tot=0
        for s in r[p].get('sends',[]):
            if s['k'].split('/')[1]!=kind or not a<=s['t']<b: continue
            for i in rec:
                due+=1; g=arr[i].get(s['k'])
                if g:
                    tot+=1; ws+=g[0][1]=='ws'; ages.append(g[0][0]-s['t']); ok+=g[0][0]-s['t']<=limit
        ages.sort(); q=lambda f: ages[int(f*(len(ages)-1))] if ages else None
        return dict(share=round(100*ok/due,1) if due else None,due=due,med=q(.5),p95=q(.95),ws=round(100*ws/tot) if tot else None,missing=due-tot)
    w,o,b=d['weak'],d['other'],d['bad']; B,F,E=m['bad'],m['free'],m['stop']
    out['named']=share(w,'live',B,F,1000); out['first30']=share(w,'live',B,B+30000,1000)['share']; out['rest']=share(w,'live',B+30000,F,1000)['share']
    out['settled']=share(w,'live',m['start']+2000,B,1000)
    if E-F>5000: out['freed']=share(w,'live',F,E,1000)
    if o>=0:
        out['other']=share(o,'live',B,F,1000)
        if behind: out['behind']=share(o,'live',B,F,1000,behind)
    if b!=w: out['tobad']=share(w,'live',B,F,1000,[b]); out['tohealthy']=share(w,'live',B,F,1000,[i for i in range(n) if i!=b])
    out['cmd']=share(w,'command',B,F,30000); out['rtconly']=share(w,'rtconly',B,F,30000)
    out['cmdo']=share(o,'command',m['start'],E,30000) if o>=0 else None
    out['dups']=sum(len(g)-1 for a in arr for g in a.values())
    false=0; states=collections.Counter()
    for p,x in enumerate(r):
        for s in x.get('sends',[]):
            kind=s['k'].split('/')[1]
            if kind=='live': continue
            states[kind+':'+s['state']]+=1
            if s['state'] in('failed','expired','rejected') and all(s['k'] in arr[i] for i in range(n) if i!=p): false+=1
    out['false']=false; out['states']=dict(states)
    out['errors']=sum(x.get('errorCount',0) for x in r)
    st=d['stats']; sec=lambda a,b:(m[b]-m[a])/1000
    out['api_ms_s']=round((st['free']['api']-st['bad']['api'])/sec('bad','free'),1); out['pg_ms_s']=round((st['free']['pg']-st['bad']['pg'])/sec('bad','free'),1)
    out['srv_in']=round((st['free']['server']['in']-st['bad']['server']['in'])/sec('bad','free')/1000,1); out['srv_out']=round((st['free']['server']['out']-st['bad']['server']['out'])/sec('bad','free')/1000,1)
    if st['bad']['links']:
        l=lambda a,b,k:round((st[b]['links'][w]['up'][k]-st[a]['links'][w]['up'][k])/sec(a,b)/1000,1)
        out['up_settled']={k:l('start','bad',k) for k in('tcp','udp')}; out['up_bad']={k:l('bad','free',k) for k in('tcp','udp')}
        out['full']=st['free']['links'][w]['up']['full']-st['bad']['links'][w]['up']['full']
    out['maxbuf']=max([max(x[1] or [0]) for x in r[w].get('samples',[]) if x[0]<E] or [0]); out['maxws']=max([x[2] for x in r[w].get('samples',[])] or [0])
    # when the live of the weak one first comes over the server
    f=[g[0][0] for i in range(n) for k,g in arr[i].items() if k.startswith(f'p{w+1}/live/') and g[0][1]=='ws' and int(g[0][0])>=B]
    out['first_ws_s']=round((min(f)-B)/1000,1) if f else None
    return out
if __name__=='__main__':
    for p in sys.argv[1:]: print(p.split('/')[-1]); [print('  ',k,v) for k,v in fig(p).items()]
