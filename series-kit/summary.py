# usage: python3 -I summary.py <lines.jsonl>... : every run in a row of its own, the invalid ones with their reason, then the ranges of the valid ones
import json,sys,collections,os
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); from rows import load
L=[x for x in load(sys.argv[1:]) if not x['event'].startswith('leave-') and x['event'] not in ('leaves','lobby')]
if not L: raise SystemExit
g=lambda x,k: '-' if not x.get(k,{}).get('players') else (f"{x[k]['lastMissedS']} ({x[k]['missedBy']}/{x[k]['players']}p {x[k]['missed']}u)" if x[k]['missed'] else f"none (0/{x[k]['players']}p)")
H=['series','build','event','players','kind','reports','run','valid','last missed, s: behind','at the event','others','missed','twice','sent','accepted','refused','layouts (ms between)','players at or behind the event that never used one: versions','p99 before/after, ms','steps before/after','busy/other cores, load']
print('| '+' | '.join(H)+' |'); print('|'+'---|'*len(H)); K=lambda x:(x['series'],x['event'],int(x['players']),x['kind'],x['reports'],x['build']); EV={'cut':'closed by both pages at once','cut-one':'closed by one page'}; RUN=lambda x: f"{x['run']}.{x['leave']}" if 'leave' in x else x['run']
for x in sorted(L,key=lambda x:(K(x),x['run'],x.get('leave',0))):
    m=x.get('machine') or {}; mc=f"{m.get('busyCores')}/{m.get('otherCores')}, {m.get('loadAvg')}"; head=[x['series'],x['build'],EV.get(x['event'],x['event']),x['players'],x['kind'],x['reports'],RUN(x)]
    if 'behind' not in x or not isinstance(x['behind'],dict): print('| '+' | '.join(map(str,head+['NO: '+'; '.join(x['why'])]+['']*12+[mc]))+' |'); continue
    row=head+['yes' if x['valid'] else 'NO: '+'; '.join(x['why']),g(x,'behind')+(' NOT OVER' if x['notOver'] else ''),g(x,'atEvent'),g(x,'others'),x['missed'],x['duplicates'],x['reportsSent'] if x['reports']=='on' else f"0 ({x['reportsWithheld']} held back)",x['accepted'],', '.join(f'{k} {v}' for k,v in x['refused'].items()) or 0,f"{x['layouts']} ({', '.join(map(str,x['layoutGapsMs'][:12]))})",', '.join(f'{s}: {v["notUsed"]}' for s,v in x['layoutsAtEvent'].items() if v['notUsed']) or 'none',f"{x['delayBefore']['p99']}/{x['delayAfter']['p99']}",f"{x['stepsBefore']['mean']}/{x['stepsAfter']['mean']}",mc]
    print('| '+' | '.join(map(str,row))+' |')
print('\nValid runs only, each value listed in run order:\n'); S=collections.OrderedDict()
for x in sorted(L,key=lambda x:(K(x),x['run'],x.get('leave',0))): S.setdefault(K(x),[]).append(x)
print('| series, event, players, kind, reports, build | valid of all | last missed, s: behind | at the event | others | layouts | missed |\n|---|---|---|---|---|---|---|')
for k,X in S.items():
    V=[x for x in X if x['valid']]; f=lambda n: ', '.join('-' if not x[n]['players'] else 'none' if x[n]['lastMissedS'] is None else str(x[n]['lastMissedS'])+('+' if x['notOver'] else '') for x in V)
    print('| '+', '.join(str(EV.get(y,y)) for y in k)+f" | {len(V)} of {len(X)} | {f('behind')} | {f('atEvent')} | {f('others')} | {', '.join(str(x['layouts']) for x in V)} | {', '.join(str(x['missed']) for x in V)} |")
C=[x for x in L if x.get('cost')]
if C:
    print('\nOwn updates of the publisher and of the two ends of the cut link: steps on average (longest), delay in ms p50/p95\n\n| run | player | before | while the reports count | after |\n|---|---|---|---|---|')
    w=lambda c: '-' if not c['n'] else f"{c['stepsMean']} ({c['stepsLongest']}), {c['delayP50']}/{c['delayP95']}"
    for x in C:
        for c in x['cost']: print(f"| {x['series']} {x['players']} {x['kind']} {x['reports']} {x['run']}{'' if x['valid'] else ' INVALID'} | {c['seat']}{' (end)' if c['end'] else ' (publisher)'} | {w(c['before'])} | {w(c['during'])} | {w(c['after'])} |")
E=[x for x in L if x.get('costEnd')]
if E:
    print('\nThe role after the reports ended: players that get their updates through each end of the closed link (its links)\n\n| run | build | reports ended, s | layouts after it: cause, s | player | before | with the reports | at the end | role |\n|'+'---|'*9)
    for x in E:
        c=x['costEnd']; f=lambda w,s: f"{'sender' if s=='0' else c[w][s]['behind']} ({c[w][s]['links']})"
        for s in c['before']: print(f"| {x['players']} {x['kind']} {x['run']}{'' if x['valid'] else ' INVALID'} | {x['build']} | {c['reportsEndedS']} | {', '.join(f'{a} {t}' for a,t in c['layoutsAfterEnd']) or 'none within 60 s'} | {s} | {f('before',s)} | {f('during',s)} | {f('after',s)} | {c['roleBack'][s]} |")
R=[x for x in L if x['kind']=='mesh' and x['event'] not in ('none','liar','cost') and 'lossesEndedBeforeFirstReport' in x]
if R:
    print('\nMesh: did the losses end before the first report? Without reports it is the time the page would have sent one\n\n| event | players | reports | build | run | valid | last missed, s | first report, s | losses ended before it |\n|'+'---|'*9)
    for x in sorted(R,key=lambda x:(K(x),x['run'])): print('|',EV.get(x['event'],x['event']),'|',x['players'],'|',x['reports'],'|',x['build'],'|',x['run'],'|','yes' if x['valid'] else 'NO','|','none' if x['lastMissedS'] is None else x['lastMissedS'],'|','none' if x['firstReportS'] is None else x['firstReportS'],'|',x['lossesEndedBeforeFirstReport'],'|')
