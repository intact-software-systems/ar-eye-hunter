import re
src=open('devsum.py').read().split("names=sorted")[0]; exec(src)
for rate in('c1','r4','r20'):
  for k in('ws','rtc','rtc-with-ws-fallback'):
    for p in('subscriber','publisher'):
        N=[f'{rate}-{k}-{p}-{i}' for i in(1,2,3)] if rate!='c1' else [f'c1-{k}-{x}' for x in 'acd'] if p=='subscriber' else []
        O=[]
        for n in N:
            g=glob.glob(f'device/{n}/runs/*.json')
            if not g or 'refused' in g[0]: 
                if rate!='c1' or g: print('   missing',n)
                continue
            O.append(one(n))
        if not O: continue
        R=lambda f,fmt='{:.0f}':'–'.join(dict.fromkeys(fmt.format(x) for x in(min(map(f,O)),max(map(f,O)))))
        pct=lambda key:R(lambda o:100*o[key][1]/max(1,o[key][0]))
        print(rate,k,p,'n',len(O),'loop med',R(lambda o:o['loop'][1] or 0),'max',R(lambda o:o['loop'][2] or 0),'| to slow: live%',pct(('slow','live','to')),'cmd%',pct(('slow','command','to')),'cmd med',R(lambda o:o['slow','command','to'][2]),'live med',R(lambda o:o['slow','live','to'][2]),'| rest live%',pct(('slow','live','rest')),'cmd%',pct(('slow','command','rest')),'p95',R(lambda o:o['slow','live','rest'][3]))
        if p=='publisher': print('      from slow: offered live%',R(lambda o:100*o['offered','live'][0]/o['offered','live'][1]),'cmd%',R(lambda o:100*o['offered','command'][0]/o['offered','command'][1]),'arrived live%',pct(('slow','live','from')),'cmd%',pct(('slow','command','from')))
        print('      gone',[o['gone'] for o in O],'gaveUp',[len(o['gaveUp'] or []) for o in O],'others',[o['othersgone'] for o in O],'online',[o['online'] for o in O],'normal',[max(v if isinstance(v,int) else 99999 for v in o['norm'].values()) for o in O])
