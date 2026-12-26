import subprocess,os,time,sys
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); from plan import runs,S
log=open(f'{S}/bench/queue.log','a',buffering=1)
for kind,out,cmd in runs():
    p=f"{S}/bench/{'gout' if kind=='game' else 'out'}/{out}.json"
    if os.path.exists(p): continue
    if os.path.exists(f'{S}/bench/STOP'): log.write('stopped\n'); break
    t=time.time()
    try: r=subprocess.run(cmd,capture_output=True,text=True,timeout=720); o=r.stdout.strip().splitlines()[-1:] or [r.stderr.strip()[-300:]]
    except subprocess.TimeoutExpired: o=['TIMEOUT']
    log.write(f"{time.strftime('%T')} {out} {time.time()-t:.0f}s | {o[0]}\n")
log.write('queue done\n')
