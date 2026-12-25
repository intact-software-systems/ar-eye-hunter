import json,sys,collections as C,statistics as st
for n in sys.argv[1:]:
    d=json.load(open(f'game/{n}.json')); a,z=d['windowStartEpochMs'],d['windowEndEpochMs']; T=(z-a)/1000
    print('==',n,'cap',d['cap'],'B/s')
    F=[f for c in d['captures'] for f in c['frames']]
    for kind in('live','presence','input','event','intent','snapshot'):
        for snd in range(3):
            off={}; car=C.defaultdict(set); by=C.Counter(); cp=C.Counter()
            for f in F:
                if f['pageIndex']==snd and f['direction']=='sent' and f['kind']==kind and a<=f['atEpochMs']<z:
                    off.setdefault(f['msgId'],f['atEpochMs']); car[f['carrier']].add(f['msgId']); by[f['carrier']]+=f['frameBytes']; cp[f['carrier']]+=1
            if not off: continue
            print(f' {kind} from p{snd}: {len(off)/T:.1f}/s msgs, rtc copies {cp["rtc"]/T:.1f}/s {by["rtc"]/T/1000:.1f} kB/s, ws {len(car["ws"])} msgs {by["ws"]/T/1000:.1f} kB/s; mean frame {(by["rtc"]+by["ws"])/max(1,cp["rtc"]+cp["ws"]):.0f} B')
            for r in range(3):
                if r==snd: continue
                g={}; cc={}
                for f in F:
                    if f['pageIndex']==r and f['direction']=='received' and f['msgId'] in off and f['kind']==kind:
                        if f['msgId'] not in g or f['atEpochMs']<g[f['msgId']]: g[f['msgId']]=f['atEpochMs']; cc[f['msgId']]=f['carrier']
                ages=sorted(g[m]-off[m] for m in g); 
                if ages: print(f'    p{r}: arrived {len(ages)}/{len(off)}, within 1 s {sum(x<=1000 for x in ages)} ({100*sum(x<=1000 for x in ages)/len(off):.0f}%), age med {ages[len(ages)//2]} p95 {ages[int(.95*len(ages))]} max {ages[-1]}, first over {dict(C.Counter(cc.values()))}')
    for i,c in enumerate(d['captures']):
        L=C.defaultdict(lambda:[0,0,0])
        for l in c['lanes']:
            if l['direction']=='sent' and a<=l['epochSecond']*1000<z: L[l['lane']][0]+=l['frames']; L[l['lane']][1]+=l['bytes']; L[l['lane']][2]=max(L[l['lane']][2],l['channels'])
        print(f' p{i} sent per s:',{k:f'{v[0]/T:.0f} fr {v[1]/T/1000:.1f} kB ch{v[2]}' for k,v in L.items()})
    if d.get('links'):
        print(' rule',d.get('rule'),d.get('log'))
        for k,v in d['links']: print('  link',k,round(v['released']['bytes']/T/1000,1),'kB/s dropped',v['queueDropped']['units'])
        for k,v in d['ws']: 
            if v['offered']['bytes']>3000: print('  ws',k,round(v['released']['bytes']/T/1000,1),'kB/s')
    for k,v in d['traffic'].items():
        if isinstance(v,(dict,list)): print('  relay',k,json.dumps(v)[:900])
