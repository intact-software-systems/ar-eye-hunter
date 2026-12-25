import json,sys,collections as C,glob
rec=json.load(open(glob.glob(sys.argv[2])[0])); r=rec['record']; b=r['phases']['bad']; b0,b1=b['startsAtEpochMs'],b['endsAtEpochMs']
S={o['outcome'].get('messageId'):(s['kind'],s['sender'],o['sentAtEpochMs']) for s in r['streams'] for o in s['offered']}
live={m for m,(k,s,at) in S.items() if k=='live' and b0<=at<b1}
hand=set(); defer=C.Counter(); inb=C.Counter(); lat=C.defaultdict(list); reasons=C.Counter()
for l in open(sys.argv[1]):
    d=json.loads(l); v=d.get('value',d); p=v.get('payload',{}); dd=p.get('data') if isinstance(p,dict) else None
    if not isinstance(dd,dict): continue
    m=dd.get('msgId'); k=dd.get('kind')
    if m not in live: continue
    if k=='congestion':
        if dd['action']=='hand-over': hand.add(m)
        if dd['action']=='defer': defer[m]+=1
    if k=='admission-outcome':
        inb[dd['carrier'],dd['outcome'],dd.get('reason')]+=1; lat[dd['carrier'],dd['outcome']].append(d['atEpochMs']-S[m][2])
print('live sends',len(live),'handed over',len(hand),'held back at one hop',len(defer))
for a,n in inb.most_common(): print(' ',a,n)
for a,x in lat.items(): x.sort(); print('  age',a,'n',len(x),'med',x[len(x)//2],'p90',x[int(len(x)*.9)])
first=min((S[m][2]-b0 for m in hand),default=None); print('first hand-over s after the change',first and first/1000)
by=C.Counter(); n=C.Counter()
arr=C.Counter(x['messageId'] for p in r['players'] for x in p['arrivals'])
for m in live:
    k='handed' if m in hand else 'held back on one link' if m in defer else 'sent at once'
    n[k]+=2; by[k]+=arr[m]
print({k:f'{by[k]}/{n[k]}' for k in n})
