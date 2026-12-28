// @vitest-environment happy-dom
import {
    expect,
    it,
    vi
} from 'vitest';

import { createTrickStage } from '../../../../apps/fjordfall/src/controls/stage-renderer.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const released = vi.hoisted(() => new Set<string>());
vi.mock('three', async (original) => ({
    ...await original<typeof import('three')>(),
    WebGLRenderer: class {
        setPixelRatio() {}
        setSize() {}
        render() {
            throw new Error('First render failed');
        }
        dispose() {
            released.add('renderer');
        }
        forceContextLoss() {
            released.add('context');
        }
    }
}));

it('releases the attached renderer and stops observing a stage when the first frame fails', () => {
    vi.stubGlobal('devicePixelRatio', 1);
    vi.stubGlobal(
        'ResizeObserver',
        class {
            observe() {}
            disconnect() {
                released.add('observer');
            }
        }
    );
    try {
        const canvas = document.body.appendChild(document.createElement('canvas'));
        Object.defineProperties(canvas, { clientWidth: { value: 120 }, clientHeight: { value: 100 } });
        const drawing = createObject(createWorld('bay'), 'dot', { x: 0, z: 0 });
        expect(() => createTrickStage(canvas, drawing)).toThrow('First render failed');
        expect(released).toEqual(new Set(['observer', 'renderer', 'context']));
    }
    finally {
        vi.unstubAllGlobals();
    }
});
