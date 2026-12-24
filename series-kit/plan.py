# usage: python3 -I plan.py [<block>...] : the blocks, their runs and their time; with --lists the three lists for the three machines; with --runs every run of the blocks
# A block is a list of units. A unit is a pair (or three) that must stay together: ours and main, or ours with and without reports, one run after the other on one machine. The build that goes first changes from round to round.
import sys,os,collections
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); from rows import read,whole
AFTER={'none':70,'cut':70,'cut-one':70,'silent':75,'silent-long':200,'server-stop':60,'server-stop-close':60,'server-stop-stay':60,'server-stop-close-early':65,'server-stop-close-late':65,'server-kill':60,'two-relays':125,'liar':175,'cost':235,'leave-dark':150,'rebuild':275,'shrink':115,'half-open':70}
LONG=('cut','cut-one','silent','server-kill','two-relays')   # without reports these are watched for 150 s
over=lambda n: 50 if n<=8 else 60 if n<=15 else 75            # calm, start, settle, 30 s before the event, the end; measured
WAYS=['away,close,away,kill','kill,away,close,away','away,kill,away,close','close,away,kill,away']; EXTRA=3   # repeats for one kind of run
O,OFF,M=('ours','on'),('ours','off'),('main','off'); FROZEN=('frozen','on')   # frozen: see variant.sh
WHO={'on':[O],'reports':[O,OFF],'main':[O,M],'all':[O,M,OFF],'frozen':[O,FROZEN],'shrink':[O,FROZEN,OFF]}
def run(b,r,n,kind,event,i,**o):
    s=o.pop('s',None) or over(n)+(max(AFTER[event],150) if r=='off' and event in LONG else AFTER[event])
    return dict(build=b,reports=r,players=n,kind=kind,event=event,run=i,seconds=s,**o)
def rounds(sets,k=3):
    U=[]
    for i in range(1,k+1):
        for event,n,kind,who in sets:
            w=WHO[who]; w=w if i%2 else w[::-1]; U.append((f'{event}-{n}-{kind}-{i}',[run(b,r,n,kind,event,i) for b,r in w]))
    return U
def leaves(ways,s,first=1): return [(f'leaves-{i}',[run(b,r,15,'tree','leaves',i,s=s,ways=w) for b,r in ([O,M] if i%2 else [M,O])]) for i,w in enumerate(ways,first)]
def lobbies(): return [(f'lobby-{up}-{i}',[run(b,'on',4,'lobby','lobby',i,s=185,up=up) for b in (('ours','main') if i%2 else ('main','ours'))]) for i in (1,2,3) for up in (1,0)]
# a new mesh changes its layout once about 20 s after it settled; these runs start their updates 30 s later, so that it is over
def calm(U,s=30): return [(u,[dict(r,rest=s,seconds=r["seconds"]+s) for r in R]) for u,R in U]
T='tree'; ME='mesh'
BLOCKS=collections.OrderedDict([
 ('calibrate',('the same on every machine',leaves(['away,close'],125)+[('silent-15-tree-1',[run(b,r,15,T,'silent',1,s=135,after=75) for b,r in (O,M)])])),
 ('crash',('a killed server, two neighbours lost at once',rounds([('server-kill',15,T,'reports'),('two-relays',15,T,'reports'),('server-kill',8,T,'on'),('two-relays',8,T,'reports')]))),
 ('silent',('silent cut of 40 s: ours, main, ours without reports',rounds([('silent',15,T,'all'),('silent',8,T,'reports')]))),
 ('silent-long',('cut longer than 150 s',rounds([('silent-long',15,T,'reports'),('silent-long',8,T,'on')]))),
 ('closed',('a link closed by one page, and by both',rounds([('cut-one',15,T,'main'),('cut',15,T,'reports'),('cut',8,T,'reports')]))),
 ('liar-cost',('lying page, cost of 150 s, no event',rounds([('liar',8,T,'on'),('liar',15,T,'on'),('cost',8,T,'on'),('cost',15,T,'on')])+rounds([('none',8,T,'on'),('none',15,T,'on'),('none',8,ME,'on'),('none',15,ME,'on')],1))),
 ('gone',('a device goes dark',rounds([('leave-dark',15,T,'main')]))),
 ('leave',('ordinary leave, four in a run',leaves(WAYS,205))),
 ('stop',('a server stops cleanly',rounds([('server-stop',15,T,'all'),('server-stop-close',15,T,'main'),('server-stop',8,T,'on'),('server-stop-close',8,T,'on')]))),
 ('stop-stay',('a server stops cleanly and nobody leaves',rounds([('server-stop-stay',15,T,'main')]))),
 ('stop-shift',('the relay closes 5 s before or after a clean stop',rounds([('server-stop-close-early',15,T,'main'),('server-stop-close-late',15,T,'main')]))),
 ('calm-15',('mesh of 15, 30 s of calm first: two neighbours lost',calm(rounds([('two-relays',15,ME,'reports')])))),
 ('calm-30',('mesh of 30, 30 s of calm first',calm(rounds([('silent',30,ME,'reports'),('two-relays',30,ME,'reports'),('cut',30,ME,'on'),('server-kill',30,ME,'on')])+rounds([('none',30,ME,'on')],1)))),
 ('calm-30-short',('mesh of 30, 30 s of calm first: with and without reports',calm(rounds([('silent',30,ME,'reports'),('two-relays',30,ME,"reports")]),50))),
 ('star-pair',('star of 6: with and without reports',rounds([('silent',6,'star','reports'),('two-relays',6,'star','reports')]))),
 ('joint-tree',('the merged build, tree of 15: recovery against the tables',rounds([('silent',15,T,'on'),('server-stop',15,T,'on'),('server-stop-close',15,T,'on'),('server-kill',15,T,'on'),('cut-one',15,T,'on')]))),
 ('joint-false',('the merged build: channels that fall back, five calm minutes, the lying player in a mesh of 15',rounds([('half-open',15,T,'on')])+calm(rounds([('liar',15,ME,'on')]))+[(u,[dict(r,after=300,seconds=r['seconds']+230) for r in R]) for u,R in rounds([('none',15,T,'on')])])),
 ('star-final',('star of 6 with the final form, reports on',rounds([('silent',6,'star','on'),('two-relays',6,'star','on')]))),
 ('variant',('the variant against the frozen build: a mesh that shrinks to a tree; a tree; a mesh',[(u,[dict(r,expect='mesh') if r['event']=='shrink' else r for r in R]) for u,R in calm(rounds([('shrink',16,'auto','shrink')]))]+rounds([('silent',15,T,'frozen')])+calm(rounds([('silent',15,ME,'on'),('two-relays',15,ME,'on')])))),
 ('liar-30',('30 players, tree: lying page',rounds([('liar',30,T,'on')])+rounds([('none',30,T,'on')],1))),
 ('30-stop',('30 players: clean stop, main against ours',rounds([('server-stop',30,T,'main'),('server-stop-close',30,T,'main')]))),
 ('lobby',('full Relic lobby when servers stop',lobbies())),
 ('30-crash',('30 players: killed server, two neighbours, clean stop',rounds([('server-kill',30,T,'on'),('two-relays',30,T,'reports'),('server-stop',30,T,'on'),('server-stop-close',30,T,'on')]))),
 ('30-cuts',('30 players: cuts',rounds([('silent',30,T,'reports'),('silent-long',30,T,'on'),('cut',30,T,'reports')]))),
 ('30-mesh',('30 players, mesh; no event; lying page',rounds([('silent',30,ME,'reports'),('cut',30,ME,'on'),('server-kill',30,ME,'on'),('two-relays',30,ME,'on'),('liar',30,T,'on')])+rounds([('none',30,T,'on'),('none',30,ME,'on')],1))),
 ('mesh-15',('mesh of 15',rounds([('silent',15,ME,'reports'),('cut',15,ME,'reports'),('two-relays',15,ME,'reports'),('server-kill',15,ME,'on')]))),
 ('mesh-8',('mesh of 8',rounds([('silent',8,ME,'reports'),('cut',8,ME,'on'),('server-kill',8,ME,'on'),('two-relays',8,ME,'on')]))),
 ('mesh-rest',('mesh of 15: clean stop, long cut, lying page, cost',rounds([('server-stop',15,ME,'on'),('silent-long',15,ME,'on'),('liar',15,ME,'on'),('cost',15,ME,'on')]))),
 ('star',('star of 6: cuts',rounds([('cut',6,'star','on'),('silent',6,'star','on')]))),
 ('rebuild',('not of the series: a dead link after the reports ended, and a rebuild by command',[('rebuild-8-tree-1',[run('ours','on',8,T,'rebuild',1)])]))])
LISTS={'one':['calibrate','stop','gone','leave','lobby','mesh-8','mesh-rest','star'],'two':['calibrate','crash','liar-cost','closed','mesh-15'],'three':['calibrate','silent','silent-long','30-crash','30-cuts','30-mesh']}
seconds=lambda b: sum(r['seconds'] for _,R in BLOCKS[b][1] for r in R)
cell=lambda x: (x['build'].split()[0],x['players'],x['kind'],x['event'],x['reports'],x.get('up'))
def next_run(block,f,session):
    X=read(f); at=collections.defaultdict(dict)
    for x in X:
        if 'unit' in x: at[x['unit'],x['attempt']][x['slot']]=x['session']
    for name,R in BLOCKS[block][1]:
        A={a:s for (u,a),s in at.items() if u==name}
        if any(len(s)==len(R) for s in A.values()): continue
        last=max(A,default=0); a=last if last and set(A[last].values())=={session} else last+1; k=len(A.get(a,{}))
        return dict(R[k],unit=name,attempt=a,slot=k,of=len(R))
    if block=='calibrate': return None
    # the whole plan has run: what did not count is run again, the kind with the fewest repeats first
    W=whole(X); want=collections.OrderedDict(); again=[]
    for _,R in BLOCKS[block][1]:
        for r in R: want.setdefault(cell(r),[]).append(r)
    for c,R in want.items():
        u='repeat-'+'-'.join(map(str,c)); done=len({x['attempt'] for x in X if x.get('unit')==u}); r=dict(R[0])
        if r['event']=='leaves':   # leaves count one by one: 8 by navigating, 3 by closing, 3 by a killed page; a repeat has only the ways that lack
            ok=collections.Counter(x['event'][6:] for x in W if 'leave' in x and x['build'].split()[0]==c[0] and x['valid']); lack=[w for w,k in (('away',8),('close',3),('kill',3)) for _ in range(k-ok[w])]; r.update(ways=','.join(lack[:4]),seconds=45+42*len(lack[:4]))
        else: lack=len(R)-sum(x['valid'] for x in W if cell(x)==c)
        if lack and done<EXTRA: again.append((done,len(again),dict(r,run=len(R)+done+1,unit=u,attempt=done+1,slot=0,of=1)))
    return min(again,key=lambda t:t[:2])[2] if again else None
if __name__=='__main__':
    B=[b for b in sys.argv[1:] if not b.startswith('-')] or list(BLOCKS); h=lambda s: f'{s//60//60}:{s//60%60:02d}'
    if '--lists' in sys.argv:
        for k,L in LISTS.items(): print(f"machine {k}: {' '.join(L)}\n  {sum(len(R) for b in L for _,R in BLOCKS[b][1])} runs, {h(sum(map(seconds,L)))} h without repeats")
    elif '--runs' in sys.argv:
        for b in B:
            for u,R in BLOCKS[b][1]: print(b,u,' | '.join(f"{r['build']} {r['reports']} {r['seconds']} s" for r in R))
    else:
        for b in B: print(f"{b:12s} {sum(len(R) for _,R in BLOCKS[b][1]):3d} runs {h(seconds(b))} h  {BLOCKS[b][0]}")
