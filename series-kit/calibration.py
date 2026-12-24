# usage: python3 -I calibration.py <setup.json> <calibrate rows> : one line for this machine, compared with the example of the kit
import json,sys,os,statistics as st
K=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,K); from rows import load
m=json.load(open(sys.argv[1]))['machine']; X=[x for x in load([sys.argv[2]]) if x['valid'] or all(w.startswith('V10') for w in x['why'])]; med=lambda v: round(st.median(v),2) if v else None; L=[x for x in X if 'leave' in x]
c=dict(m,rows=len(X),delayP50Ms=med([x['delayBefore']['p50'] for x in X]),delayP99Ms=med([x['delayBefore']['p99'] for x in X]),busyShare=med([x['machine']['busyCores']/m['cores'] for x in X]),otherCores=med([x['machine']['otherCores'] for x in X]),leaveLayoutS=med([x['newLayout']['publishedS'] for x in L]),leaveInUseS=med([x['newLayout']['usedBehindS'] for x in L if x['newLayout']['usedBehindS']]),builds=sorted({x['build'] for x in X}))
print('calibration '+json.dumps(c)); f=K+'/example-calibration.json'
if os.path.exists(f) and X:
    e=json.load(open(f)); W=[f'{k} is {c[k]}, there {e[k]}' for k in ('cores','node','bun','postgres','chromium','playwright') if str(c[k])!=str(e[k])]
    if len(X)<6: W.append(f'only {len(X)} of 6 rows are usable')
    if c['delayP99Ms']>1.5*e['delayP99Ms']: W.append(f"99 % of the updates took {c['delayP99Ms']} ms, there {e['delayP99Ms']}")
    if c['leaveLayoutS'] and abs(c['leaveLayoutS']-e['leaveLayoutS'])>0.2: W.append(f"the layout after a leave came after {c['leaveLayoutS']} s, there {e['leaveLayoutS']}")
    if c['busyShare']>0.7: W.append(f"{c['busyShare']:.0%} of the cores were busy")
    print(f"\nAgainst machine {e['name']}: "+('NOT comparable: '+'; '.join(W) if W else 'comparable'))
