# usage: python3 -I leave.py <lines.jsonl>...: every leave of a relay in a row of its own, then the valid ones of main and ours side by side
import json,sys,os,statistics as st
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); from rows import load
W={'leave-close':'a closed','leave-away':'b navigated','leave-kill':'c killed','leave-dark':'d device gone','leaves':'run stopped'}
X=[x for x in load(sys.argv[1:]) if x['event'] in W]; X.sort(key=lambda x:(x['event'],x['build'].split()[0],x['run'],x.get('leave',0)))
G=lambda x:[x[k] for k in('behind','atEvent','others')]; last=lambda x: max([g['lastMissedS'] for g in G(x) if g['lastMissedS'] is not None],default=None); at=lambda x,k:(x.get('newLayout') or {}).get(k); show=lambda v:'-' if v is None else v
print('| way | build | run.leave | valid | behind the relay | steps to it | update every, ms | layout published, s | in use by those behind, s | last missed, s | missed per player behind | missed in all | server recorded, s | layouts: cause, s | lanes closed, s | reports sent | delay p50/p99 before, ms |\n|'+'---|'*17)
for x in X:
    h=['',W[x['event']],x['build'],f"{x['run']}.{x.get('leave',1)}"]
    if 'left' not in x: print(' | '.join(map(str,h+['NO: '+'; '.join(x['why'])]))[1:],'|'); continue
    f=x['left']; b=x['behind']
    print(' | '.join(map(str,h+['yes' if x['valid'] else 'NO: '+'; '.join(x['why']),b['players'],x['proof'].get('stepsAway','-'),x['rateMs'],show(at(x,'publishedS')),show(at(x,'usedBehindS')),('none' if last(x) is None else last(x) if not x['notOver'] else f'{last(x)} NOT OVER'),round(b['missed']/max(1,b['players']),1),x['missed'],', '.join(f'{a} {t}' for a,t in f['serverRecorded'][:3]) or 'nothing',', '.join(f'{a} {t}' for a,t in f['layoutsAt'][:6]) or 'none',', '.join(str(t) for a,t in sorted(f['lanesClosedS'],key=lambda y:y[1])) or 'none',x['reportsSent'],f"{x['delayBefore']['p50']}/{x['delayBefore']['p99']}"]))[1:],'|')
fmt=lambda v: '-' if not v else f'{st.median(v):.2f} ({min(v):.2f} to {max(v):.2f})'; V=[x for x in X if x['valid'] and 'left' in x]
print('\nValid leaves only: median (least to most), seconds after the leave\n\n| way | build | leaves, runs | behind the relay | layout published | in use by those behind | last missed | missed per player behind |\n|'+'---|'*8)
for k in dict.fromkeys((x['event'],x['build'],x['rateMs']) for x in V):
    v=[x for x in V if (x['event'],x['build'],x['rateMs'])==k]; c=lambda f:[y for y in map(f,v) if y is not None]
    print('|',W[k[0]],'|',k[1],f'(every {k[2]} ms)','|',f"{len(v)}, {len(set(x['run'] for x in v))}",'|',', '.join(str(x['behind']['players']) for x in v),'|',fmt(c(lambda x:at(x,'publishedS'))),'|',fmt(c(lambda x:at(x,'usedBehindS'))),'|',fmt(c(last)),'|',fmt([x['behind']['missed']/max(1,x['behind']['players']) for x in v]),'|')
P=[x for x in V if 'leave' in x and at(x,'publishedS') is not None]
if P: print('\nDo later leaves of a run differ from its first? Layout published, s\n\n| build | '+' | '.join(f'leave {i}' for i in range(1,5))+' |\n|'+'---|'*5); [print('|',n,'|',' | '.join(fmt([at(x,'publishedS') for x in P if x['build']==n and x['leave']==i]) for i in range(1,5)),'|') for n in dict.fromkeys(x['build'] for x in P)]
