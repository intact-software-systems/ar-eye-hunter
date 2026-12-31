import json,sys,statistics as st
def breaks(f):
    d=json.load(open(f)); w=d['run']['weak'][0]; sid=d['sessionIds'][w]; L=d['logs'][w]; names=d['names']; out=[]
    http=sorted((t-took,t,k) for k,v in L['wire'].items() if k.startswith('http') for t,_,took in v)
    got={(k,fr,seq) for k,fr,seq,_,_,_ in L['arrivals']}
    B=d['breaks']+[d['badEndedAt']]
    for b,e in zip(B,B[1:]):
        r=[(t,sid in s) for t,s in d['roster'] if s is not None and b-3000<=t<e]
        before=[x for t,x in r if t<b]; off=next((t for t,x in r if t>=b and not x),None); on=next((t for t,x in r if off and t>off and x),None)
        rel=lambda t:None if t is None else round((t-b)/1000,2)
        def req(pred,after): return next(((rel(s),rel(t),k[-3:]) for s,t,k in http if s>=after and t<e and pred(k)),None)
        op=next((t for t,k,_ in L['lifecycle'] if b<=t<e and k=='open'),None)
        ev=[(rel(t),k,x) for t,k,x in L['lifecycle'] if b<=t<e]
        cl=[(rel(s),rel(t),k[-6:]) for s,t,k in http if b<=s<e and '|GET|' in k and '/clients/' in k]
        gr=[(rel(s),rel(t),k[-6:]) for s,t,k in http if b<=s<e and '|GET|' in k and '/groups/' in k]
        pu=[(rel(s),rel(t),k[-6:]) for s,t,k in http if b<=s<e and '|PUT|' in k and '/groups/' in k]
        miss=ack=n=0
        for q,l in enumerate(d['logs']):
            if q==w or not off: continue
            for k,seq,due,at,h in l['sends']:
                if k=='command' and off<=at<(on or e):
                    n+=1
                    if (k,names[q],seq) not in got: miss+=1; ack+=h>=0 and l['states'][h][0]=='acknowledged'
        out.append(dict(before=all(before),off=rel(off),on=rel(on),gap=None if not(off and on) else round((on-off)/1000,2),ev=ev,client=cl,group=gr,put=pu,sent=n,missed=miss,ack=ack))
    return d,out
if __name__=='__main__':
    for f in sys.argv[1:]:
        d,o=breaks(f); print('##',f.split('/')[-1],'peers',d['readyPeers'],'cpu %.0f'%(100*d['processorBusy']))
        for x in o: print('  ',json.dumps(x)[:1500])
