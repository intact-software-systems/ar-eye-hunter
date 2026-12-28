// @vitest-environment happy-dom
import {
    act,
    createElement,
    useSyncExternalStore
} from 'react';
import { createRoot } from 'react-dom/client';
import {
    expect,
    it,
    vi
} from 'vitest';

import { StudioHeader } from '../../../../apps/fjordfall/src/controls/actions/studio-header.tsx';
import { SoundBank } from '../../../../apps/fjordfall/src/controls/sound-bank.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { useChallenge } from '../../../../apps/fjordfall/src/drawing/guide/use-challenge.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import { WorldLibrary } from '../../../../apps/fjordfall/src/world/world-library.ts';

vi.mock('@shared-web/browser/rallar.ts', () => ({
    rallar: {
        data: {
            open: async () => {
                throw Error('Offline');
            }
        }
    }
}));

it.each(['Back', 'Browser Back', 'Escape'])('%s returns from Build through the parked draft to Draw', async (route) => {
    const nextId = () => crypto.randomUUID();
    const library = new WorldLibrary({
        nextId,
        now: Date.now,
        exclusive: (operation) => operation(),
        open: async () => ({
            get: async () => undefined,
            getAll: async () => [],
            set: async () => {},
            close: async () => true
        })
    });
    const studio = new Studio({ library, nextId });
    await studio.files.start();
    studio.paint(createTrout());
    studio.mode('Create');
    const draft = studio.snapshot().draft;
    expect(draft).toBeDefined();
    studio.mode('Build');
    const audio = new SoundBank();
    const home = vi.fn();
    function Editor() {
        const view = useSyncExternalStore(studio.subscribe, studio.snapshot);
        const challengeState = useChallenge(view);
        return view.mode === 'Play' ? null : createElement(StudioHeader, { studio, audio, challengeState, home, resume: false });
    }
    const container = document.createElement('div');
    const root = createRoot(container);
    const back = () => container.querySelector<HTMLButtonElement>('.creation-back')!;
    function goBack() {
        if (route === 'Escape') {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
        }
        else if (route === 'Browser Back') {
            window.dispatchEvent(new PopStateEvent('popstate'));
        }
        else {
            back().click();
        }
    }
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    try {
        await act(() => root.render(createElement(Editor)));
        await act(() => studio.mode('Play'));
        expect(back()).toBeNull();
        await act(() => studio.mode('Build'));
        expect(back().textContent).toBe('Back to draft');
        await act(goBack);
        expect(studio.snapshot().mode).toBe('Create');
        expect(studio.snapshot().draft).toBe(draft);
        await act(goBack);
        expect(studio.snapshot().mode).toBe('Draw');
        expect(studio.snapshot().draft).toBe(draft);
        await act(() => studio.mode('Build'));
        expect(back().textContent).not.toContain('draft');
        await act(goBack);
        expect(studio.snapshot().mode).toBe('Draw');
        expect(studio.snapshot().draft).toBe(draft);
    }
    finally {
        await act(() => root.unmount());
        studio.dispose();
        vi.unstubAllGlobals();
    }
});
