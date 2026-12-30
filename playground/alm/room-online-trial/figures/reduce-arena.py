"""Reduces the raw runs of the slow AR Eye guest to what the marks need: python3 -I reduce-arena.py <raw.jsonl>"""
import collections, json, sys

# What a page shows besides its match, its connection and its messages.
OTHER = ('Rotate for combat', 'incoming', 'Joined arena.', 'Match #', 'ws unknown')


def shown(page):
    match, *rest = page.split(' | ')
    return ' | '.join([match[:14]] + [part[:90] for part in rest if not part.startswith(OTHER)])


for line in open(sys.argv[1]):
    run = json.loads(line)
    end = run['matchSeenAtS'] + 180
    sent = lambda who: [e for e in run['host'] if e['kind'] == 'pose' and e['username'] == who
                        and e['from'] == 'director' and e['direction'] == 'sent' and e['atEpochMs'] / 1000 < end]
    own = sorted(e['atEpochMs'] / 1000 for e in sent('alice'))
    first = {}
    for e in sent('bob'):
        first.setdefault(e['sentAtEpochMs'], e['atEpochMs'] / 1000)
    sockets = lambda who: [[e['atEpochMs'] / 1000, e['kind'], e['reason']] for e in run[who] if e['kind'].startswith('socket')]
    seconds, last = [], None
    for at, host, guest in run['seconds']:
        host, guest = shown(host), shown(guest)
        if (host, guest) != last:
            seconds.append([at, host, guest])
            last = (host, guest)
    print(json.dumps(dict(
        arm=run['arm'], slowMs=run['slowMs'], matchSeenAtS=run['matchSeenAtS'],
        ownPoseGapsOver150Ms=[[round(a, 2), round(b - a, 3)] for a, b in zip([0] + own, own + [end]) if b - a > .15],
        newGuestPosesBySecond=sorted(collections.Counter(int(t) for t in first.values()).items()),
        hostSockets=sockets('host'), guestSockets=sockets('guest'), pages=seconds), separators=(',', ':')))
