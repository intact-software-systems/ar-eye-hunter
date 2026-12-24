# usage: python3 -I lines.py <rows/block.jsonl>... : one short line per run with every figure the tables use, in parts of 25 lines, each part with its line count and sha256
import json,sys,os,hashlib
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); from rows import load
KEEP=['machineName','block','unit','attempt','slot','build','event','way','survivors','players','kind','reports','run','leave','rateMs','valid','why','link','lastMissedS','notOver','missed','duplicates','reportsSent','reportsWithheld','firstReportS','lossesEndedBeforeFirstReport','accepted','refused','layouts','layoutReasons','layoutGapsMs','layoutsUnder1s','newLayout','left','delayBefore','delayAfter','stepsBefore','stepsAfter','cost','costEnd','wsClosed','cutOff','acted','roundWaitS','serversBackS']
def short(x):
    out={k:x[k] for k in KEEP if x.get(k) not in (None,[],{},'')}
    for k in ('behind','atEvent','others'):
        if isinstance(x.get(k),dict): out[k]={a:b for a,b in x[k].items() if a!='each'}
    m=x.get('machine') or {}; out['machine']={a:m.get(a) for a in ('busyCores','otherCores')}
    if x['event']=='lobby' and 'each' in x: out['hit']=[{'up':(e.get('wsUpS') or [None])[0],'place':e.get('takeAtS'),'hit':e.get('hit')} for e in x['each']]
    return json.dumps(out,separators=(',',':'))
L=[short(x) for x in load(sys.argv[1:])]
for i in range(0,len(L),25):
    part=L[i:i+25]; print(f"PART {i//25+1} of {-(-len(L)//25)}: {len(part)} lines, sha256 {hashlib.sha256((chr(10).join(part)+chr(10)).encode()).hexdigest()}"); print('\n'.join(part))
