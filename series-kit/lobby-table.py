# usage: python3 -I lobby.py <lobby lines.jsonl>: every lobby run in a row; seconds after the stop
import json,sys,os
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); from rows import load
print('| build | servers left | way | run | valid | hunters cut off | connected again | page said so | Keeper\'s place free | taken over | begun, hunters in it | round waited for the missing one | servers back |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|')
for x in sorted((x for x in load(sys.argv[1:]) if x['event']=='lobby'),key=lambda x:(x['survivors'],x['commit'],x['run'])):
    h=['|',x['build'],'|',x['survivors'],'|',x['way'],'|',x['run'],'|','yes' if x['valid'] else 'NO: '+'; '.join(x['why'])[:80],'|']
    if 'each' not in x: print(*h); continue
    a=x['acted']; hit=[e for e in x['each'] if e['hit']]; up=[e['wsUpS'][0] for e in hit if e.get('wsUpS')]; words=[s for e in hit for s in e['says'] if 'onnect' in s or 'server' in s.lower()]; t=[e['takeAtS'] for e in x['each'] if e['takeAtS'] is not None]
    print(*h,x['cutOff'],'|',', '.join(f'{u:.1f}' for u in up) or 'not recorded','|','; '.join(dict.fromkeys(words)) or 'nothing','|',min(t) if t else 'never','|',a.get('tookOver','never'),'|',f"{a['began']}, {a['partyWhenBeginning']}" if 'began' in a else 'never','|',x.get('roundWaitS') or 'not ended','|',x.get('serversBackS','-'),'|')
