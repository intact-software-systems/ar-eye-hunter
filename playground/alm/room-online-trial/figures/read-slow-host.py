import json,sys,collections
rows=collections.defaultdict(list)
for l in open(sys.argv[1]):
    d=json.loads(l); s=d['seconds']; end=max(160,s[-1][0]); two=0
    for (t,a,g),n in zip(s,s[1:]+[[end,'','']]):
        if 'You host' in a and 'You host' in g: two+=n[0]-t
    back=next((t for t,a,g in s if d['guestHostsAt'] and t>d['guestHostsAt'] and '2/4' in a and 'You host' not in a),None)
    rows[d['slowMs'],d['arm']].append((d['guestHostsAt'],round(two,1),d['socketClosedAt'],back,s[-1][1][:40]+' / '+s[-1][2][:40]))
for k in sorted(rows): 
    print(k)
    for r in rows[k]: print('   guest hosts',r[0],'two hosts',r[1],'closed',r[2],'old host back as player',r[3],'| end:',r[4])
