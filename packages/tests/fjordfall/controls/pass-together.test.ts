import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { PassTogether, type Recipient } from '../../../../apps/fjordfall/src/controls/encounters/pass-together.tsx';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const world = createWorld('cove');
const visitor = { ...createObject(world, 'one', { x: 1, z: 1 }), name: 'Pebble' };
const resident = { ...visitor, id: 'two' };

function render(holder: Recipient | undefined, busy = false) {
    return renderToStaticMarkup(createElement(PassTogether, {
        visitor,
        resident,
        holder,
        hide: false,
        hidingPlace: 'resident',
        switchGame() {},
        busy,
        toy: '★',
        pass() {},
        stop() {},
        home() {},
        build() {}
    }));
}

it('offers distinct passes even to identically named friends and has no countdown for the player', () => {
    const markup = render(undefined);
    expect(markup).toContain('Your turn');
    expect(markup).toContain('Pass to visitor');
    expect(markup).toContain('Pass to resident');
    expect(markup).not.toContain('disabled');
    expect(markup).toContain('★');
});

it.each(['visitor', 'resident'] as const)('leaves stop and build available during the %s return', (holder) => {
    const markup = render(holder);
    expect(markup).toContain('Pebble passes back');
    expect(markup).toMatch(/aria-label="Pass to visitor"[^>]*disabled/);
    expect(markup).toMatch(/aria-label="Pass to resident"[^>]*disabled/);
    expect(markup).toContain('<button>Call home</button>');
    const saving = render(holder, true);
    expect(saving).toContain('<button disabled="">Call home</button>');
    expect(saving).toContain('<button>Stop and build</button>');
    expect(saving).toContain('<button>Stop</button>');
});
