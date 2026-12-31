import json,csv,sys,glob
sys.path.insert(0,'.')
import judge,ten,k4,read_arena
out=[]
def add(table,where,build,run,**m):
    for k,v in m.items(): out.append([table,where,build,run,k,'' if v is None else round(v,1) if isinstance(v,float) else v])
F='rtc-with-ws-fallback'
for c in('ws',F,'rtc'):
    for a,b in(('A','main'),('K2','K2')):
        for i in range(1,6):
            r=judge.read(f'runs/online/{a}-{c}-j{i}.json'); add('two minutes',c,b,i,in_room_pct=r['inroom'],weak_commands_in_time_pct=r['command/weak'],weak_live_in_time_pct=r['live/weak'],connection_lost=r['lost'])
T={'ws':[('main',['online/A-ws-ten1']+[f'online/Ag-ws-ten{i}' for i in(2,3,4)]),('K2',['online/K2-ws-ten1']+[f'online/K2g-ws-ten{i}' for i in(2,3,4)])],F:[('main',[f'online/Ag-{F}-ten1','ten/A-fallback-2']),('K2',[f'online/K2g-{F}-ten1','ten/K2-fallback-2'])],'rtc':[('main',['online/Ag-rtc-ten1']),('K2',['online/K2g-rtc-ten1'])]}
def tens(table,c,b,i,f):
    r,o=ten.ten(f); add(table,c,b,i,received_in_time_pct=o['command','recv'][1],sent_in_time_pct=o['command','sent'][1],in_room_pct=r['inroom'],connection_lost=r['lost'],ever_received_by_minute_pct=' '.join(map(str,o['command','recv'][4])))
for c,bs in T.items():
    for b,fs in bs:
        for i,f in enumerate(fs,1): tens('ten minutes',c,b,i,f'runs/{f}.json')
for tag,table,n in(('slow','slow guest, five minutes',3),('ws','ten minutes, K4 pair',1)):
    for a,b in(('A','main'),('K4','K4')):
        for i in range(1,n+1):
            m,x=k4.row(f'runs/k4/{a}-{tag}{i}.json')
            add(table,'ws',b,i,received_in_time_pct=m['recv'],sent_in_time_pct=m['sent'],in_room_pct=m['inroom'],others_miss_it_s=m['gone'],leaves=m['leaves'],connection_lost=m['lost'],socket_dropped=m['drops'],sent_to_it_while_away_and_acknowledged=x['fate'].get('while off the list: acknowledged',0))
def arena(path):
    n={}
    for l in open(path):
        d=json.loads(l); n[d['arm']]=n.get(d['arm'],0)+1; yield d,read_arena.read(d),n[d['arm']]
def dw(path):
    n={}
    for l in open(path):
        d=json.loads(l); n[d['arm']]=n.get(d['arm'],0)+1; ch=[]; last=None
        for s in d['seconds']:
            if s[1][:3]!=last: ch.append(s[0]); last=s[1][:3]
        yield d,ch[1:],n[d['arm']]
N={'A':'main','M':'main','K4':'K4'}
for d,r,i in arena('runs/k4/arena.jsonl'):
    h=d.get('hostNotices'); add('slow guest, AR Eye Hunter','game',N[d['arm']],i,guest_pose_seconds_pct=r['guestShare'],lost_signal_notices=None if h is None else sum('lost signal' in x for _,x in h))
for d,ch,i in dw('runs/k4/dw-guest.jsonl'): add('slow guest, Dropworks','game',N[d['arm']],i,gone_and_back_at_s=' '.join(map(str,ch)))
for f in sorted(glob.glob('runs/stuck/s*.json')):
    d=json.load(open(f)); b,e=d['badStartedAt'],d['badEndedAt']; lc=d['logs'][d['run']['weak'][0] if d['run'].get('weak') else 2]['lifecycle']
    off=next(((t-b)/1000 for t,k,_ in lc if t>b and k=='app-away'),None); on=next(((t-e)/1000 for t,k,_ in lc if t>e and k=='app-back'),None)
    add('return after slow answers','measuring room',f"main, {d['run']['slowAnswersMs']/1000} s slower for {round((e-b)/60000)} min",f[-6] if 'short' in f else 1,thrown_out_after_s=off,back_after_the_end_s=on)
for d,r,i in arena('runs/stuck/arena.jsonl'):
    off=next(t for t,k,_ in r['guestSockets'] if k=='closed-by-page'); on=next(t for t,h,g in d['seconds'] if t>90 and 'peers 5' in read_arena.short(g))
    add('return after slow answers','AR Eye Hunter','main, 1.5 s slower for 90 s',i,thrown_out_after_s=off,back_after_the_end_s=on-90)
for d,ch,i in dw('runs/stuck/dw.jsonl'): add('return after slow answers','Dropworks','main, 1.5 s slower for 90 s',i,thrown_out_after_s=d['socketClosedAt'],back_after_the_end_s=ch[1]-90)
D='onlineK2/playground/alm/room-online-trial/figures/'
for f,when in(('slow-host-2026-12-28','first runs'),('slow-host-shifted-2026-12-29','start moved'),('slow-host-repaired-2026-12-30','with the renewal repaired')):
    n={}
    for l in open(D+f+'.jsonl'):
        d=json.loads(l); s=d['seconds']; end=max(160,s[-1][0]); b={'A':'main'}.get(d['arm'],d['arm'][:2]); q=(b,d['slowMs']); n[q]=n.get(q,0)+1
        add('slow host, Dropworks',f"{d['slowMs']/1000} s slower, {when}",b,n[q],guest_hosts_after_s=d['guestHostsAt'],two_pages_host_for_s=float(sum(m[0]-t for (t,a,g),m in zip(s,s[1:]+[[end,'','']]) if 'You host' in a and 'You host' in g)))
for a,b in(('A','main'),('K2','K2')):
    for i in(1,2,3):
        d=json.load(open(f'runs/online/{a}-ws-list{i}.json')); d['roster']=[x for x in d['roster'] if x[0]<d['badEndedAt']]; off,n=k4.roster(d); add('two minutes, the server\'s list','ws',b,i,readings=n,listed_pct=100*(n-off)/n)
import readback
for c,cond in(('good','good path'),('bad','bad path')):
    for a,b in(('A','today'),('S','shorter')):
        for i in((1,) if c=='good' else (1,2,3)):
            _,bs=readback.breaks(f'runs/back/{a}-{c}-{i}.json')
            for n,x in enumerate(bs,1):
                own=any(k=='disconnected' for _,k,_x in x['ev']); hit=any(k=='close' and t<1 for t,k,_x in x['ev'])
                kind='not on the list before' if not x['before'] else 'counted' if hit and x['gap'] else 'the reset did not break the connection'
                op=next((t for t,k,_x in x['ev'] if k=='open'),None)
                add('way back',cond,b,f'{i}, break {n}',kind=kind)
                if kind=='counted': add('way back',cond,b,f'{i}, break {n}',off_the_list_s=round(x['gap'],2),from_socket_open_to_listed_s=round(x['on']-op,2),commands_sent_meanwhile=x['sent'],commands_never_received=x['missed'],of_those_acknowledged=x['ack'])
w=csv.writer(open(sys.argv[1],'w'),lineterminator='\n'); w.writerow(['table','where','build','run','measure','value']); w.writerows(out); print(len(out))
