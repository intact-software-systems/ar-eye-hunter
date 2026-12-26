import json,glob,os,statistics as st,collections as C,sys
R=C.defaultdict(list)
def one(n):
    t=json.load(open(f'device/{n}.json')); d=json.load(open(glob.glob(f'device/{n}/runs/*.json')[0])); r=d['record']
    b=r['phases']['bad']; b0,b1=b['startsAtEpochMs'],b['endsAtEpochMs']; sl=t['player']
    sent={o['outcome'].get('messageId'):(s['kind'],s['sender'],o['sentAtEpochMs']) for s in r['streams'] for o in s['offered']}; sent.pop(None,None)
    out={'n':n}
    def deliv(a,z,to,frm,k):
        P=[p for p in r['players'] if p['playerId'] in to]; due=got=0; ages=[]
        for p in P:
            g={x['messageId']:x['atEpochMs'] for x in p['arrivals']}
            for m,(kk,s,at) in sent.items():
                if kk==k and s in frm and s!=p['playerId'] and a<=at<z: due+=1; 
                else: continue
                if m in g: got+=1; ages.append(g[m]-at)
        ages.sort(); return due,got,(ages[len(ages)//2] if ages else None),(ages[int(.95*len(ages))] if ages else None)
    allp={p['playerId'] for p in r['players']}; oth=allp-{sl}
    for ph,(a,z) in {'settled':(b0-29000,b0),'slow':(b0,b1),'after':(b1+5000,b1+60000)}.items():
        for k in('live','command'):
            out[ph,k,'to']=deliv(a,z,{sl},allp,k); out[ph,k,'from']=deliv(a,z,oth,{sl},k); out[ph,k,'rest']=deliv(a,z,oth,oth,k)
    sch={'live':200,'command':1000}
    for s in r['streams']:
        if s['sender']==sl: out['offered',s['kind']]=(sum(b0<=o['sentAtEpochMs']<b1 for o in s['offered']),round((b1-b0)/sch[s['kind']]))
    p=next(p for p in r['players'] if p['playerId']==sl); con=[((c['startsAtEpochMs']-b0)/1000,(c['endsAtEpochMs']-b0)/1000) for c in p['connected']]
    out['gone']=[(round(con[i][1]),round(con[i+1][0]-con[i][1],1)) for i in range(len(con)-1)]; out['endgone']=con[-1][1]<(b1-b0)/1000+60
    out['othersgone']=sum(len(q['disconnections']) for q in r['players'] if q['playerId']!=sl)
    rec=d['measures']['recovery']; out['online']=rec['untilOnline'].get('afterMs',rec['untilOnline']['kind']); out['norm']={k:v.get('afterMs',v['kind']) for k,v in rec['untilNormal'].items()}
    wb=[w for w in d['measures']['wayBack'] if w['playerId']==sl]; out['gaveUp']=wb[0]['gaveUp'] if wb else None
    L=[x for x in t['loops'][sl] if b0<=x[0]<b1]; S=[x for x in t['loops'][sl] if x[0]<b0]; out['loop']=(round(st.median(x[1] for x in S)),round(st.median(x[1] for x in L)) if L else None,round(max(x[1] for x in L)) if L else None)
    O=[x[1] for q in oth for x in t['loops'][q] if b0<=x[0]<b1]; out['othersloop']=(round(st.median(O)),max(O)); out['cpu']=d['processor'] if 'processor' in d else None
    return out
names=sorted(f[7:-5] for f in glob.glob('device/*.json') if f[7:9] in('r4','r2','c1'))
f=lambda x:f'{x[1]}/{x[0]} {x[2]}/{x[3]}'
for n in names:
    if not glob.glob(f'device/{n}/runs/*.json'): print(n,'NO RECORD'); continue
    o=one(n)
    print(n,'| loop',o['loop'],'others',o['othersloop'],'| offered',o.get(('offered','live')),o.get(('offered','command')))
    for ph in('settled','slow','after'): print('   ',ph,'live to',f(o[ph,'live','to']),'from',f(o[ph,'live','from']),'rest',f(o[ph,'live','rest']),'| cmd to',f(o[ph,'command','to']),'from',f(o[ph,'command','from']),'rest',f(o[ph,'command','rest']))
    print('    gone(at s, for s)',o['gone'],'ended away' if o['endgone'] else '','others gone',o['othersgone'],'gaveUp',len(o['gaveUp'] or []),'online',o['online'],'normal',o['norm'])
