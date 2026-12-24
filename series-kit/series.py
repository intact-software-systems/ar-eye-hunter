# Runs blocks unattended. Called by series.sh. Every row is written when its run ends; what is missing is found from the rows, so a stop costs at most one pair.
import sys,os,json,fcntl,signal,subprocess,time,socket,shlex
K=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,K); import plan; from rows import read,load
E=os.environ; W=E['WORK']; S=json.load(open(W+'/setup.json')); LIMIT=float(E['MAX_MIN'])*60; T0=time.time(); child=None; stopping=False
say=lambda *a: print(time.strftime('%F %T'),*a,flush=True); rows=lambda b: f'{W}/rows/{b}.jsonl'
def cpu():
    c=list(map(int,open('/proc/stat').readline().split()[1:9])); P={}
    for d in os.listdir('/proc'):
        if d.isdigit():
            try: s=open(f'/proc/{d}/stat').read(); f=s[s.rindex(')')+2:].split(); P[d]=(s[s.index('(')+1:s.rindex(')')],int(f[11])+int(f[12]))
            except OSError: pass
    return sum(c)-c[3]-c[4],P
def check():
    if subprocess.run(['pgrep','-f','node .*(run|lobby)\\.mjs --?[a-z]'],capture_output=True).stdout: return 'a run of the kit is still going'
    for p in (28080,28081,28082,28083,28099,25176):
        with socket.socket() as s:
            if s.connect_ex(('127.0.0.1',p))==0: return f'port {p} is in use by another program'
    a,P=cpu(); time.sleep(10); b,R=cpu(); used=(b-a)/1000
    if used>0.6: return f'the machine is not calm: {used:.1f} cores in use, most by '+', '.join(f'{n} {c/1000:.1f}' for c,n in sorted(((c-P.get(d,(0,0))[1],n) for d,(n,c) in R.items()),reverse=True)[:3])
def tables(b):
    out=''.join(subprocess.run([sys.executable,'-I',f'{K}/{t}',rows(b)],capture_output=True,text=True).stdout for t in ('summary.py','leave.py','lobby-table.py') if any(kind(t,x) for x in load([rows(b)])))
    if b=='calibrate': out=subprocess.run([sys.executable,'-I',f'{K}/calibration.py',f'{W}/setup.json',rows(b)],capture_output=True,text=True).stdout+'\n'+out
    open(f'{W}/tables/{b}.md','w').write(f"# {b}: {plan.BLOCKS[b][0]}, machine {S['machine']['name']}\n\n{out}"); return out
kind=lambda t,x: (x['event'].startswith('lea')) if t=='leave.py' else x['event']=='lobby' if t=='lobby-table.py' else not x['event'].startswith('lea') and x['event']!='lobby'
def one(b,r,session):
    global child
    B=S[r['build']]; tag=dict(block=b,machineName=S['machine']['name'],build=B['build'],unit=r['unit'],attempt=r['attempt'],slot=r['slot'],of=r['of'],session=session)
    env={**E,'DB_TEMPLATE':B['template'],'RELIC_PAGE':B['relic']}; out=rows(b); c=B['commit'][:8]
    if r['event']=='lobby': tag.update(up=r['up'],players=4,kind='lobby',reports='on'); a=['lobby.mjs',B['tree'],c,str(r['up']),str(r['run']),out,'away']
    else:
        a=['run.mjs','--tree',B['tree'],'--page',B['page'],'--commit',c,'--players',r['players'],'--kind',r['kind'],'--event',r['event'],'--reports',r['reports'],'--run',r['run'],'--out',out,'--series',b]
        if 'ways' in r: a+=['--ways',r['ways'],'--rate',200]
        if 'rest' in r: a+=['--rest',r['rest']]
        if 'expect' in r: a+=['--expect',r['expect']]
        if 'after' in r: env['AFTER_S']=str(r['after'])
    env['ROW']=json.dumps(tag); before=os.path.getsize(out) if os.path.exists(out) else 0
    if before and open(out,'rb').read()[-1:]!=b'\n': open(out,'a').write('\n'); before+=1
    with open(f'{W}/last-run.log','w') as log:
        child=subprocess.Popen(['node',f'{K}/{a[0]}',*map(str,a[1:])],env=env,stdout=log,stderr=log,cwd=W)
        try: child.wait(r['seconds']*1.7+60)
        except subprocess.TimeoutExpired:
            child.send_signal(signal.SIGINT)
            try: child.wait(30)
            except subprocess.TimeoutExpired: child.kill(); child.wait()
    child=None; new=[x for x in read(out) if x.get('session')==session and x.get('unit')==r['unit'] and x.get('attempt')==r['attempt'] and x.get('slot')==r['slot']]
    if not new and not stopping:   # it ended without a row
        new=[{**tag,'series':b,'commit':c,'event':r['event'],'players':r['players'],'kind':r['kind'],'reports':r['reports'],'run':r['run'],'valid':False,'why':['the run ended without a row, see last-run.log'],'at':time.strftime('%FT%T')}]; open(out,'a').write(json.dumps(new[0])+'\n')
    return new
def status():
    for b in plan.BLOCKS:
        X=load([rows(b)])
        if X: n=plan.next_run(b,rows(b),None); print(f"{b:12s} {len(X)} rows, {sum(x['valid'] for x in X)} count; "+('finished' if n is None else 'next '+n['unit']))
    print('running, process '+open(W+'/pid').read() if locked() else 'not running'); print(subprocess.run(['tail','-3',W+'/series.log'],capture_output=True,text=True).stdout,end='')
def locked():
    f=open(W+'/lock','a')
    try: fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB); return False
    except BlockingIOError: return True
def names(a):
    B=[]
    for x in a:
        for b in plan.LISTS.get(x,[x]):
            if b not in plan.BLOCKS: sys.exit(f'no block {b}; ./series.sh alone lists them')
            B.append(b)
    return B
def main(a):
    global stopping
    if a[:1]==['--status']: return status()
    if a[:1]==['--stop']:
        if not locked(): return print('not running')
        os.kill(int(open(W+'/pid').read()),signal.SIGTERM); return print('it ends the run and stops; the pair is run again next time')
    if a[:1]==['--tables']: return [print(tables(b)) for b in plan.BLOCKS if os.path.exists(rows(b))] and None
    only=a[:1]==['--check']; B=names(a[only:]); lock=open(W+'/lock','a')
    try: fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except BlockingIOError: sys.exit('The series is already running: ./series.sh --status')
    why=check()
    if why: say('Not started:',why); sys.exit(1)
    if only: return
    open(W+'/pid','w').write(str(os.getpid())); session=f'{int(T0)}-{os.getpid()}'
    def stop(*_):
        global stopping
        stopping=True
        if child: child.send_signal(signal.SIGTERM)
    signal.signal(signal.SIGTERM,stop); signal.signal(signal.SIGINT,stop); os.set_inheritable(lock.fileno(),False)
    subprocess.run(['nft','delete','table','inet','s7run'],stderr=subprocess.DEVNULL)
    if subprocess.run([K+'/pg.sh','start']).returncode: sys.exit('PostgreSQL did not start')
    try:
        for b in B:
            bad=0; say(f'block {b}: {plan.BLOCKS[b][0]}, about {plan.seconds(b)//60} min')
            while not stopping:
                r=plan.next_run(b,rows(b),session)
                if r is None: say(f'block {b} is finished'); break
                # a pair is not begun when it cannot end in time
                need=r['seconds'] if r['of']==1 or r['slot'] else sum(x['seconds'] for u,R in plan.BLOCKS[b][1] if u==r['unit'] for x in R)
                if time.time()-T0+need*1.1>LIMIT: say(f"{E['MAX_MIN']} minutes are nearly over. To go on: ./series.sh {' '.join(B[B.index(b):])}"); tables(b); return
                new=one(b,r,session)
                if stopping: break
                ok=all(x['valid'] for x in new); bad=0 if any(x['valid'] for x in new) else bad+1; say(f"{b} {r['unit']} {S[r['build']]['build']} reports {r['reports']}:",'counts' if ok else 'does not count: '+'; '.join(w for x in new for w in x['why'])[:300])
                if bad>=5: say('Five runs in a row did not count. Stopped: look at the reasons above and at last-run.log'); tables(b); return
            print(tables(b),flush=True)
            if stopping: say('stopped from outside'); return
        say('all blocks are finished: '+' '.join(B))
    finally: subprocess.run(['nft','delete','table','inet','s7run'],stderr=subprocess.DEVNULL); subprocess.run([K+'/pg.sh','stop'])
main(sys.argv[1:])
