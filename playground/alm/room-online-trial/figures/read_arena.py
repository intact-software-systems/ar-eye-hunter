"""Reads the slow AR Eye guest's runs. Every time is in seconds from the beginning of the slowness."""
import json, math, sys
def poses(entries, who, sent): return [e for e in entries if e['kind']=='pose' and e['username']==who and e['from']=='director' and e['direction']==sent]
def read(d):
    # `matchSeenAtS` is negative: the match was seen before the slowness began.
    end=d['matchSeenAtS']+180
    host=[e for e in d['host'] if e['atEpochMs']/1000<end]
    own=sorted(e['atEpochMs']/1000 for e in poses(host,'alice','sent'))
    gaps=[b-a for a,b in zip([0]+own,own+[end])]
    published={}
    for e in poses(host,'bob','sent'): published.setdefault(e['sentAtEpochMs'],e['atEpochMs']/1000)
    seconds={int(t) for t in published.values()}
    sockets=lambda es:[(round(e['atEpochMs']/1000,1),e['kind'].replace('socket-',''),e['reason']) for e in es if e['kind'].startswith('socket')]
    matches=lambda i:[(t,x) for t,x in ((s[0],s[i].split(' | ')[0]) for s in d['seconds'])]
    return dict(arm=d['arm'],slowMs=d['slowMs'],end=round(end,1),longestGap=round(max(gaps),1),
        guestShare=round(100*len(seconds)/math.ceil(end),1),hostSockets=sockets(d['host']),guestSockets=sockets(d['guest']))
DROP=('Rotate for combat','incoming','Joined arena.','Match #')
def short(x):
    parts=x.split(' | '); return ' | '.join([parts[0][:10]]+[p for p in parts[1:] if not p.startswith(DROP) and p!='ws unknown'])
if __name__=='__main__':
    for f in sys.argv[1:]:
        for l in open(f):
            d=json.loads(l); print('\n##',read(d)); last=None
            for t,h,g in d['seconds']:
                now=(short(h),short(g))
                if now!=last: print('  ',round(t,1),'\n      host ',now[0][:200],'\n      guest',now[1][:250]); last=now
