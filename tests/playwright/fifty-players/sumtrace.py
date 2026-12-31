import json,sys,collections
d=json.load(open(sys.argv[1]));ev=d['traceEvents'] if isinstance(d,dict) else d
names={};proc={}
for e in ev:
    if e.get('ph')=='M':
        if e['name']=='thread_name': names[(e['pid'],e['tid'])]=e['args']['name']
        if e['name']=='process_name': proc[e['pid']]=e['args']['name']
X=[e for e in ev if e.get('ph')=='X' and e.get('dur')]
if not X: print('SUM none',len(ev)); sys.exit()
t0=min(e['ts'] for e in X)
print('SUM events',len(ev),'span',round((max(e['ts'] for e in X)-t0)/1e6,1))
n=lambda e:(proc.get(e['pid'],'?')+'/'+names.get((e['pid'],e['tid']),'?'))
for e in sorted(X,key=lambda e:-e['dur'])[:45]: print('LONG',round((e['ts']-t0)/1e6,2),round(e['dur']/1e3),'ms',n(e),e['name'],json.dumps(e.get('args',{}))[:160])
c=collections.Counter()
for e in X: c[(n(e),e['name'])]+=e['dur']
for k,v in c.most_common(25): print('TOTAL',round(v/1e6,1),*k)
