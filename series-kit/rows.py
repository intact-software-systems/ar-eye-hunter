# The rows of a block. A line that a crash cut short is skipped. So are runs stopped from outside, and pairs that a stop broke in the middle: such a pair is run again whole.
import json,collections
def read(f):
    out=[]
    try: lines=open(f).read().split('\n')
    except FileNotFoundError: return out
    for l in lines:
        try: x=json.loads(l)
        except ValueError: continue
        if not x.get('interrupted'): out.append(x)
    return out
def whole(X):
    slots=collections.defaultdict(set)
    for x in X:
        if 'unit' in x: slots[x['unit'],x['attempt']].add(x['slot'])
    return [x for x in X if 'unit' not in x or len(slots[x['unit'],x['attempt']])==x['of']]
def load(files): return [x for f in files for x in whole(read(f))]
