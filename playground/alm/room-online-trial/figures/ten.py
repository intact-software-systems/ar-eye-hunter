import json,sys,statistics as st,judge
def ten(f):
    r=judge.read(f); d=json.load(open(f)); w=d['run']['weak'][0]; names=d['names']; b0,b1=d['badStartedAt'],d['badEndedAt']; got={}
    for q,l in enumerate(d['logs']):
        for k,fr,seq,_,at,_c in l['arrivals']: got.setdefault((k,fr,seq,q),at)
    o={}
    for k in('command','notification','live'):
        for way in('recv','sent'):
            n=0; ages=[]; perMin=[[0,0] for _ in range(10)]
            for s,l in enumerate(d['logs']):
                if (way=='sent')!=(s==w): continue
                for kk,seq,due,at,h in l['sends']:
                    if kk!=k or not b0<=due<b1: continue
                    for q in ([w] if way=='recv' else [x for x in range(3) if x!=w]):
                        n+=1; m=perMin[min(9,int((due-b0)/60000))]; m[0]+=1
                        t=got.get((k,names[s],seq,q))
                        if t: ages.append(t-due); m[1]+=1
            L=1000 if k=='live' else 30000
            o[k,way]=(n,round(100*sum(a<=L for a in ages)/n,1),round(100*len(ages)/n,1),round(st.median(ages)/1000,1) if ages else None,[round(100*a/b) for b,a in perMin if b])
    return r,o
if __name__=='__main__':
    for f in sys.argv[1:]:
        r,o=ten(f); print('##',f,'room %.1f lost %d cpu %.0f late %d untrue %d'%(r['inroom'],r['lost'],r['cpu'],r['late'],r['untrue']))
        for k,v in o.items(): print('  ',*k,'n %d in time %s ever %s median age %s s; by minute %s'%v)
