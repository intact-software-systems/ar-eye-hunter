import { controls } from '../controls.ts';
import type { Creation, Edit } from '../creation.ts';
import type { Journey } from '../journey.ts';

export function demonstrate(game: Journey) {
    game.choices.hidden = true;
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    line.setAttribute('stroke-dasharray', '8 12');
    game.loopSample = line;
    document.querySelector('polyline')!.after(line);
    const start = performance.now();
    const trace = (now: number) => {
        if (!line.isConnected || game.view.held || game.view.mode !== 'draw') {
            return;
        }
        const count = game.view.reduced.matches ? 48 : Math.min(48, Math.round((now - start) / 28));
        const r = Math.min(innerWidth, innerHeight) * .21;
        line.setAttribute(
            'points',
            Array.from(
                { length: count },
                (_, i) =>
                    [
                        innerWidth / 2 + r * Math.cos(i * Math.PI / 24),
                        innerHeight / 2 + r * Math.sin(i * Math.PI / 24)
                    ]
                        .join(',')
            ).join(' ')
        );
        if (count < 48) {
            requestAnimationFrame(trace);
        }
    };
    requestAnimationFrame(trace);
}

function animateExample(game: Journey, edits: Edit[]) {
    const halo = document.querySelector('circle')!;
    const edit = edits[0];
    const from = edit.kind === 'paint' ? edit.points[0] : edit.from;
    const to = edit.kind === 'paint' ? from : edit.to;
    const start = performance.now();
    game.refresh();
    let step = -1;
    function show(now: number) {
        if (game.suggestion !== edits) {
            return;
        }
        const elapsed = now - start;
        const hold = edit.kind === 'bend' || edit.kind === 'press' ? 420 : 140;
        const amount = Math.min(1, Math.max(0, (elapsed - hold) / 600));
        const p = {
            x: from.x + (to.x - from.x) * amount,
            y: from.y + (to.y - from.y) * amount,
            z: from.z + (to.z - from.z) * amount
        };
        halo.style.visibility = 'visible';
        halo.setAttribute('cx', String(innerWidth / 2 + p.x * game.view.scale));
        halo.setAttribute('cy', String(innerHeight / 2 - p.y * game.view.scale));
        halo.setAttribute('r', String(14 + 10 * Math.min(1, elapsed / hold)));
        if (amount > 0 && Math.floor(amount * 10) !== step) {
            step = Math.floor(amount * 10);
            game.preview(edit.kind === 'paint' ? edit : { ...edit, to: p });
        }
        if (amount < 1) {
            requestAnimationFrame(show);
        }
        else {
            halo.style.visibility = 'hidden';
        }
    }
    requestAnimationFrame(show);
}

export function example(game: Journey, kind: Edit['kind']) {
    const from = resolveAnchor(game.friend!, kind);
    if (!from) {
        controls(game);
        game.say('Touch the clay where you want to start.');
        return;
    }
    const to = { ...from };
    if (kind === 'pull') {
        to.y = 1.53;
        to.x = .55;
    }
    if (kind === 'bend') {
        to.x += .28;
    }
    if (kind === 'press') {
        to.z -= .16;
    }
    const edit: Edit = kind === 'paint' ? { kind, points: [from] } : { kind, from, to };
    const hints = {
        pull: 'Drag out from the edge.',
        bend: 'Hold, then drag sideways.',
        press: 'Hold still, then lift.',
        paint: 'Tap to paint a spot.'
    };
    const edits = [edit];
    game.view.settle();
    game.suggest({ name: kind === 'pull' ? 'ear' : kind === 'paint' ? 'spot' : kind, edits }, hints[kind]);
    if (game.suggestion === edits && !game.view.reduced.matches) {
        animateExample(game, edits);
    }
}

function resolveAnchor(body: Creation, kind: Edit['kind']) {
    const targetY = kind === 'pull' ? 1 : .1;
    let nearest;
    let limit = Infinity;
    for (let y = 1; y >= -1; y -= 1 / 16) {
        for (let x = -1; x <= 1; x += 1 / 16) {
            const distance = (x - .21) ** 2 + (y - targetY) ** 2;
            if (distance >= limit) {
                continue;
            }
            const point = body.front(x, y);
            if (point && Math.abs(point.z) <= 1.5) {
                nearest = point;
                limit = distance;
            }
        }
    }
    return nearest;
}
