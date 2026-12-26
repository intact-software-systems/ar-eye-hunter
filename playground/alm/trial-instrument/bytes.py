import json,sys,collections as C
for n in sys.argv[1:]:
    d=json.load(open(f'game/{n}.json')); a,z=d['windowStartEpochMs'],d['windowEndEpochMs']; T=(z-a)/1000; b=C.Counter(); c=C.Counter()
    for f in d['captures'][0]['frames']:
        if f['direction']=='sent' and a<=f['atEpochMs']<z: b[f['kind']]+=f['frameBytes']; c[f['kind']]+=1
    print(n,{k:f'{v/T/1000:.1f} kB/s {c[k]/T:.1f}x{v/c[k]:.0f}' for k,v in b.most_common()},'sum %.0f'%(sum(b.values())/T/1000))
