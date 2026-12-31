"""Judges the counted runs of K4 by the marks of 904e7ba68. Usage: k4.py <tag> (slow, ws, fb, two, dead)"""
import json,glob,sys,os,collections,statistics as st
from ten import ten
def others(d):
    """For each healthy page: the absences of the weak player as (start, length) in s from the start of the bad time, until the end of the record."""
    w=d['run']['weak'][0]; b0,end=d['badStartedAt'],d['endAt']; out=[]
    for q,l in enumerate(d['logs']):
        if q==w: continue
        since=None; gone=[]; seen=False
        for t,names in l['online']+[[end,d['names']]]:
            here=len(names)==len(d['names']); seen|=here
            if not here and since is None: since=t
            if here and since is not None:
                a,b=max(since,b0),min(t,end)
                if b>a: gone.append((round((a-b0)/1000,1),round((b-a)/1000,1)))
                since=None
        assert seen, 'never shown online'
        out.append(gone)
    return out
def roster(d):
    s=d['sessionIds'][d['run']['weak'][0]]; r=[(t,x) for t,x in d['roster'] if t>=d['badStartedAt'] and x is not None]
    return sum(s not in x for _,x in r), len(r)
def fate(d):
    """Commands to the weak player that it never got: what each sender was told."""
    w=d['run']['weak'][0]; off=[(a*1000+d['badStartedAt'],(a+n)*1000+d['badStartedAt']) for a,n in others(d)[0]]; got={(fr,seq) for k,fr,seq,*_ in d['logs'][w]['arrivals'] if k=='command'}; c=collections.Counter()
    for s,l in enumerate(d['logs']):
        if s==w: continue
        for k,seq,due,at,h in l['sends']:
            if k=='command' and d['badStartedAt']<=due<d['badEndedAt'] and (d['names'][s],seq) not in got:
                x=l['states'][h] if at else ['not offered','','']; c[('while off the list: ' if any(a<=due<b for a,b in off) else 'while on it: ')+x[0]+('' if x[1] in('null','') else ' '+str(json.loads(x[1]).get('reason',json.loads(x[1]).get('code',''))))]+=1
    return dict(c)
def row(f):
    r,o=ten(f); d=json.load(open(f)); oth=others(d); w=d['run']['weak'][0]; b0=d['badStartedAt']
    lc=[(round((t-b0)/1000,1),k,x[:60]) for t,k,x in d['logs'][w]['lifecycle'] if t>=b0]
    return dict(inroom=r['inroom'],recv=o['command','recv'][1],sent=o['command','sent'][1],liverecv=o['live','recv'][1],livesent=o['live','sent'][1],
        notrecv=o['notification','recv'][1],lost=r['lost'],drops=sum(k=='close' for _,k,_x in lc),gone=st.mean(sum(x for _,x in g) for g in oth),leaves=st.mean(len(g) for g in oth),
        healthy=r['command/healthy'],livehealthy=r['live/healthy'],late=r['late'],untrue=r['untrue'],cpu=r['cpu'],peers=r['peers']),dict(others=oth,roster=roster(d),fate=fate(d),recvmin=o['command','recv'][4],sentmin=o['command','sent'][4],lifecycle=lc,lists={k:v[1:4] for k,v in o.items() if v[1:4]})
if __name__=='__main__':
    tag=sys.argv[1]; R={a:{os.path.basename(f)[len(a)+1+len(tag):-5]:row(f) for f in sorted(glob.glob(f'runs/k4/{a}-{tag}[0-9].json'))} for a in('A','K4')}
    for a in R:
        for i,(m,x) in R[a].items():
            print(f"## {a} {tag}{i}: cpu {m['cpu']:.0f} peers {m['peers']}; received by minute {x['recvmin']}; sent {x['sentmin']}\n   others miss it {x['others']}; server list without it {x['roster']}; never got: {x['fate']}")
            if '-v' in sys.argv: print('   ',x['lifecycle'])
    ks=sorted(set(R['A'])&set(R['K4'])); print('pairs',ks)
    if ks:
        for m in R['A'][ks[0]][0]:
            A=[R['A'][k][0][m] for k in ks]; K=[R['K4'][k][0][m] for k in ks]; D=[y-x for x,y in zip(A,K)]; t={5:2.776,4:3.182,3:4.303}.get(len(D))
            print(f"  {m:12} A {' '.join('%6.1f'%v for v in A)} | K4 {' '.join('%6.1f'%v for v in K)} | {st.mean(D):+7.1f}"+(f" ± {t*st.stdev(D)/len(D)**.5:.1f}" if t else ''))
