import json,sys
def gfig(path):
    d=json.load(open(path)); a,b=d['windowStartEpochMs'],d['windowEndEpochMs']; P=len(d['captures']); r={'cap':d['cap']}
    for kind in('live','event','presence','snapshot','heartbeat'):
        off={}; ws=set(); got={}
        for c in d['captures']:
            for f in c['frames']:
                if f['kind']!=kind: continue
                if f['pageIndex']==0 and f['direction']=='sent' and a<=f['atEpochMs']<b:
                    off[f['msgId']]=min(off.get(f['msgId'],1e18),f['atEpochMs'])
                    if f['carrier']=='ws': ws.add(f['msgId'])
        for c in d['captures'][1:]:
            for f in c['frames']:
                if f['direction']=='received' and f['kind']==kind and f['msgId'] in off: q=(f['pageIndex'],f['msgId']); got[q]=min(got.get(q,1e18),f['atEpochMs'])
        if not off: continue
        ages=sorted(v-off[m] for (_,m),v in got.items()); due=len(off)*(P-1); q=lambda x: round(ages[int(x*(len(ages)-1))]) if ages else None
        r[kind]=dict(share=round(100*sum(x<=1000 for x in ages)/due,1),ever=round(100*len(ages)/due,1),med=q(.5),p95=q(.95),sent=len(off),ws=round(100*len(ws)/len(off)))
    ws=sorted(f['atEpochMs'] for f in d['captures'][0]['frames'] if f['kind']=='live' and f['direction']=='sent' and f['carrier']=='ws'); r['first_ws']=round((ws[0]-a)/1000,1) if ws else None
    m=dict((x[0],x[1]) for x in d['marks'] if x[0].startswith('window')); s=(b-a)/1000
    out=lambda M:sum(v[1] for v in M['p2p'] if v[0].startswith('p0>')); W=lambda M,k:sum(v for n,v in M['ws'][0] if k in n)
    r['kB_s']=dict(p2p_offered=round((out(m['window-end'])-out(m['window-start']))/s/1000,1),up_ws=round((W(m['window-end'],'client>')-W(m['window-start'],'client>'))/s/1000,1),down_ws=round((W(m['window-end'],'upstream>')-W(m['window-start'],'upstream>'))/s/1000,1))
    return r
if __name__=='__main__':
    for p in sys.argv[1:]: print(p.split('/')[-1]); [print('  ',k,v) for k,v in gfig(p).items()]
