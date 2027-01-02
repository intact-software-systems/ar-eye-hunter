// @vitest-environment happy-dom
import { buildSync } from 'esbuild';
import { act, createElement, StrictMode, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { RoomViewer } from '@shared-react/room-viewing/room-viewer.tsx';
import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';

/** The viewer's connection to the server. */
class Connection extends EventTarget {
    static readonly all: Connection[] = [];
    readonly url: string;
    isOpen = true;
    constructor(url: URL) {
        super();
        this.url = String(url);
        Connection.all.push(this);
    }
    close(): void {
        this.isOpen = false;
    }
    receive(frame: object): Promise<void> {
        return act(async () => void this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(frame) })));
    }
    end(code: number): Promise<void> {
        return act(async () => void this.dispatchEvent(Object.assign(new Event('close'), { code })));
    }
}

function decodeScore({ score }: ApiJsonObject): string {
    if (typeof score !== 'string') {
        throw new TypeError('No score');
    }
    return score;
}

function drawScore(score: string): ReactElement {
    if (score.startsWith('undrawable')) {
        throw new RangeError('No place for this score');
    }
    return createElement('output', null, score);
}

let container: HTMLElement;
let root: Root;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('WebSocket', Connection);
    configureApiClient({ apiBaseUrl: 'https://api.example' });
    Connection.all.length = 0;
    container = document.createElement('div');
    root = createRoot(container);
});
afterEach(async () => {
    await act(async () => root.unmount());
    configureApiClient({});
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

async function openLink(hash: string): Promise<void> {
    location.hash = hash;
    await act(async () =>
        root.render(createElement(
            StrictMode,
            null,
            createElement(RoomViewer<string>, { decodeView: decodeScore, renderView: drawScore })
        ))
    );
}

const readOpen = () => Connection.all.filter(({ isOpen }) => isOpen);
const readPicture = () => container.querySelector('output')?.textContent;
const readSentence = (role: 'status' | 'alert') => container.querySelector(`[role=${role}]`)?.textContent;

it('draws the newest view, and one sentence and no old picture whenever there is none', async () => {
    await openLink('viewing-1');
    expect(readOpen().map(({ url }) => url)).toEqual(['wss://api.example/api/room-viewings/viewing-1/watch']);
    const [connection] = readOpen();
    expect(readSentence('status')).toContain('Connecting');

    await connection.receive({ kind: 'view', view: { score: '1-0' } });
    await connection.receive({ kind: 'view', view: { score: '2-0' } });
    expect([readPicture(), readSentence('status')]).toEqual(['2-0', undefined]);

    await connection.receive({ kind: 'paused' });
    expect(readPicture()).toBeUndefined();
    expect(readSentence('status')).toBe(
        'There is nothing to show right now. When the players show something at this link, it appears here.'
    );

    await connection.receive({ kind: 'view', view: { score: '3-0' } });
    expect(readPicture()).toBe('3-0');

    await connection.end(4410);
    expect(readPicture()).toBeUndefined();
    expect(readSentence('status')).toContain('nothing to watch at this link');
});

it('says that there is nothing to show for a view that the app refuses, and draws the next good one', async () => {
    await openLink('viewing-1');
    const [connection] = readOpen();
    await connection.receive({ kind: 'view', view: { score: 7 } });
    expect(readPicture()).toBeUndefined();
    expect(readSentence('status')).toContain('nothing to show');
    await connection.receive({ kind: 'view', view: { score: '1-0' } });
    expect(readPicture()).toBe('1-0');
});

it('keeps the page when a view cannot be drawn, says that there is nothing to show, and draws the next good one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await openLink('viewing-1');
    const [connection] = readOpen();
    for (const score of ['undrawable', 'undrawable again']) {
        await connection.receive({ kind: 'view', view: { score: '1-0' } });
        expect([readPicture(), readSentence('status')]).toEqual(['1-0', undefined]);
        await connection.receive({ kind: 'view', view: { score } });
        await connection.receive({ kind: 'view', view: { score } });
        expect(readPicture()).toBeUndefined();
        expect(readSentence('status')).toContain('There is nothing to show. This page cannot read');
    }
    await connection.receive({ kind: 'paused' });
    expect(readSentence('status')).toContain('nothing to show right now');
});

it('keeps what the picture remembers from one view to the next', async () => {
    await openLink('viewing-1');
    const [connection] = readOpen();
    await connection.receive({ kind: 'view', view: { score: '1-0' } });
    const picture = container.querySelector('output');
    await connection.receive({ kind: 'view', view: { score: '2-0' } });
    expect(picture!.textContent).toBe('2-0');
    expect(container.querySelector('output')).toBe(picture);
});

it('follows the address to another viewing and shows nothing of the one before', async () => {
    await openLink('viewing-1');
    const [first] = readOpen();
    await first.receive({ kind: 'view', view: { score: '1-0' } });
    await act(async () => {
        location.hash = 'viewing-2';
        dispatchEvent(new Event('hashchange'));
    });
    expect(readPicture()).toBeUndefined();
    expect(readOpen().map(({ url }) => url)).toEqual(['wss://api.example/api/room-viewings/viewing-2/watch']);
});

it.each(['', 'not an id'])('connects to nothing for the broken link %j', async (hash) => {
    await openLink(hash);
    expect(readSentence('alert')).toContain('not complete');
    expect(Connection.all).toEqual([]);
});

it('leaves no connection open when its page is gone', async () => {
    await openLink('viewing-1');
    await act(async () => root.render(null));
    expect(readOpen()).toEqual([]);
});

it('bundles without the room client, the agreement or the sender', () => {
    const { metafile } = buildSync({
        entryPoints: ['packages/shared-react/room-viewing/room-viewer.tsx'],
        bundle: true,
        format: 'esm',
        external: ['react'],
        tsconfig: 'packages/shared-react/tsconfig.json',
        write: false,
        metafile: true
    });
    const inputs = Object.keys(metafile.inputs);
    expect(inputs.filter((file) => file.startsWith('packages/shared-web/')).toSorted()).toEqual([
        'packages/shared-web/browser/api-client-config.ts',
        'packages/shared-web/browser/rooms/viewing/rallar-room-viewer.ts'
    ]);
    expect(inputs.filter((file) => file.startsWith('packages/shared-react/')).toSorted()).toEqual([
        'packages/shared-react/room-viewing/room-viewer.tsx',
        'packages/shared-react/room-viewing/room-viewing-link.ts'
    ]);
});
