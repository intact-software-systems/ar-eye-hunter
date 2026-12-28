import json,glob,re,collections,statistics as st
def group(k):
    if 'room.shed' in k: return 'app'
    if 'al-control' in k: return 'receipts' if 'nack' not in k and 'repair' not in k else 'repairs'
    if 'clock' in k or '/api/time' in k: return 'clock'
    if 'rtc-signaling' in k or 'webrtc/ice' in k: return 'signalling'
    if '|ping' in k or '|pong' in k or 'rtc|up' in k and 'shed' not in k and 'al-' not in k: return 'link pings'
    if '|rtt|' in k or 'dead-link' in k: return 'link reports'
    if 'overlay.topology' in k: return 'layout'
    if k.startswith('http|') and ('/auth/' in k or '/config' in k): return 'login, configuration'
    if k.startswith('http|POST') and '/clients/' in k: return 'session renewal'
    if k.startswith('http|POST') and '/sessions/' in k: return 'room presence renewal'
    if 'group-state' in k or 'client-state' in k or 'view.inv' in k or k.startswith('http|GET'): return 'membership, room state'
    if k.startswith('http|'): return 'join, presence'
    return 'other '+k
for c in ('ws','rtc-with-ws-fallback','rtc'):
    fs=[f for f in sorted(glob.glob(f'runs/online/base-{c}-[0-9].json'))]
    acc=collections.defaultdict(lambda:[[],[]])
    print('\n##',c,len(fs))
    for f in fs:
        d=json.load(open(f)); b0,b1=d['badStartedAt'],d['badEndedAt']; l=d['logs'][2]; T=(b1-b0)/1000
        away=[(round((t-b0)/1000,1),k) for t,k,_ in l['lifecycle'] if b0<=t and k in('disconnected','connected','app-back')]
        print(f[-8:],'lost',[a for a in away],'reasons',set(r[:19] for t,k,r in l['lifecycle'] if k=='disconnected' and t>b0),'sockets unlisted')
        for who in (2,0):
            sums=collections.defaultdict(lambda:[0,0,0])
            for k,v in l['wire'].items() if who==2 else d['logs'][0]['wire'].items():
                for t,n,m in v:
                    if b0<=t<b1: s=sums[group(k)]; s[0]+=1; s[1]+=n; s[2]=max(s[2],n)
            for g,s in sums.items(): acc[(who,g)][0].append(s[0]/T); acc[(who,g)][1].append((s[1]/T,s[2]))
    for who in (2,0):
        print('  weak page' if who==2 else '  healthy page')
        for (w,g),(n,b) in sorted(acc.items(),key=lambda x:-sum(y[0] for y in x[1][1])):
            if w==who: print(f'    {g:26} {sum(n)/len(fs):7.2f}/s {sum(x[0] for x in b)/len(fs):8.0f} B/s largest {max(x[1] for x in b)}')
