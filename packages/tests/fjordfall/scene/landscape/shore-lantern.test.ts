import * as THREE from 'three';
import {
    expect,
    it,
    vi
} from 'vitest';

import { createLagoon } from '../../../../../apps/fjordfall/src/home/lagoon.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { ShoreLantern } from '../../../../../apps/fjordfall/src/scene/landscape/shore-lantern.ts';

const play = new SoloPlay(createLagoon());
const start = play.advance(0, idleInput);
const near = { ...start, poses: [{ ...start.poses[0], z: 24.5 }], tick: 150 };
const level = { file: 'large.glb', bytes: 2, heightMetres: 3, textureSize: 256, textureBytes: 1024, clipSeconds: { Orbit: 6 } };
const ultra = { ...level, file: 'ultra.glb' };
const files = { 'atlas-beacon': [ultra, level, { ...level, file: 'medium.glb' }, { ...level, file: 'small.glb' }] };

function createCore() {
    const scene = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    mesh.name = 'Crystal';
    scene.add(mesh);
    const track = new THREE.NumberKeyframeTrack('Crystal.position[y]', [0, 6], [0, 12]);
    return { scene, animations: [new THREE.AnimationClip('Orbit', 6, [track])] };
}

function lampColour(lantern: ShoreLantern) {
    const lamp = lantern.root.children.find((node) =>
        node instanceof THREE.Mesh && node.visible && node.position.y > 1 && node.material instanceof THREE.MeshBasicMaterial
    );
    if (!(lamp instanceof THREE.Mesh)) {
        throw new Error('Expected a visible light');
    }
    return lamp.material.color.getHex();
}

it('keeps the built-in light responsive without any prepared art', () => {
    const notices: boolean[] = [];
    const onLantern = (lit: boolean) => notices.push(lit);
    const lantern = new ShoreLantern({ files: {}, baseUrl: '/', fetch, parse: async () => createCore(), onLantern, redraw: vi.fn() });
    lantern.play(start, 1, true);
    const idle = lampColour(lantern);
    lantern.play(near, 1, true);
    expect(lampColour(lantern)).not.toBe(idle);
    lantern.play({ ...near, tick: 190 }, 1, true);
    lantern.play({ ...start, tick: 220 }, 1, true);
    expect(lampColour(lantern)).toBe(idle);
    expect(notices).toEqual([true, false]);
    lantern.dispose();
});

it('shows the latest Orbit phase across a late detail change, then rests and respects reduced motion', async () => {
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const redraw = vi.fn().mockImplementationOnce(first.resolve).mockImplementationOnce(second.resolve);
    const fetch = vi.fn(async () => new Response('ok'));
    const lantern = new ShoreLantern({ files, baseUrl: '/game/', fetch, parse: async () => createCore(), onLantern: vi.fn(), redraw });
    lantern.play(near, 2, false);
    await first.promise;
    const high = lantern.root.getObjectByName('Crystal')!;
    expect(high.position.y).toBe(0);
    lantern.play({ ...near, tick: 240 }, 1, false);
    expect(high.position.y).toBeCloseTo(3);
    lantern.play({ ...near, tick: 330 }, 1, false);
    await second.promise;
    const medium = lantern.root.getObjectByName('Crystal')!;
    expect(medium).not.toBe(high);
    expect(medium.position.y).toBeCloseTo(6);
    expect(fetch).toHaveBeenCalledWith('/game/medium.glb', expect.anything());
    lantern.play({ ...near, tick: 420 }, 1, true);
    expect(medium.position.y).toBe(0);
    lantern.play({ ...near, tick: 600 }, 1, false);
    expect(medium.position.y).toBeCloseTo(12);
    lantern.play({ ...near, tick: 900 }, 1, false);
    expect(medium.position.y).toBeCloseTo(12);
    lantern.dispose();
    expect(lantern.root.getObjectByName('Crystal')).toBeUndefined();
});

it('clears a lit notice during graphics recovery and ignores a core that finishes after disposal', async () => {
    const notices: boolean[] = [];
    const onLantern = (lit: boolean) => notices.push(lit);
    const staleFrames: string[] = [];
    const redraw = () => staleFrames.push(lantern.root.uuid);
    const started = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<ReturnType<typeof createCore>>();
    const lantern = new ShoreLantern({
        files,
        baseUrl: '/',
        fetch: async () => new Response('ok'),
        parse: () => {
            started.resolve();
            return pending.promise;
        },
        onLantern,
        redraw
    });
    lantern.play(near, 2, false);
    await started.promise;
    lantern.dispose();
    lantern.dispose();
    const model = createCore();
    const released = Promise.withResolvers<void>();
    const mesh = model.scene.getObjectByName('Crystal');
    if (!(mesh instanceof THREE.Mesh)) {
        throw new Error('Missing core');
    }
    mesh.geometry.addEventListener('dispose', () => released.resolve());
    pending.resolve(model);
    await released.promise;
    expect(notices).toEqual([true, false]);
    expect(staleFrames).toEqual([]);
    expect(lantern.root.getObjectByName('Crystal')).toBeUndefined();
});

it.each(['HTTP 404', 'missing Orbit', 'missing metadata'])(
    'releases high detail and restores the responsive lamp after a failed downgrade (%s)',
    async (failure) => {
        const high = createCore();
        const medium = { ...level, file: 'medium.glb', clipSeconds: failure === 'missing metadata' ? {} : level.clipSeconds };
        const mesh = high.scene.getObjectByName('Crystal');
        if (!(mesh instanceof THREE.Mesh)) {
            throw new Error('Missing core');
        }
        const released = Promise.withResolvers<void>();
        mesh.geometry.addEventListener('dispose', () => released.resolve());
        const downloads: string[] = [];
        const fetch = async (url: RequestInfo | URL) => {
            downloads.push(String(url));
            return url === '/medium.glb' && failure === 'HTTP 404' ? new Response(null, { status: 404 }) : new Response(String(url));
        };
        const frames: string[] = [];
        const redraw = () => frames.push(lantern.root.getObjectByName('Crystal') ? 'Crystal' : 'Lamp');
        const lantern = new ShoreLantern({
            files: { 'atlas-beacon': [ultra, level, medium] },
            baseUrl: '/',
            fetch,
            parse: async (bytes) => new TextDecoder().decode(bytes) === '/large.glb' ? high : { scene: new THREE.Group(), animations: [] },
            onLantern: vi.fn(),
            redraw
        });
        lantern.play(start, 2, false);
        await vi.waitFor(() => expect(lantern.root.getObjectByName('Crystal')).toBeDefined());
        lantern.play(near, 1, false);
        await released.promise;
        expect(lantern.root.getObjectByName('Crystal')).toBeUndefined();
        expect(frames).toEqual(['Crystal', 'Lamp']);
        const lit = lampColour(lantern);
        for (let tick = 151; tick < 210; tick++) {
            lantern.play({ ...start, tick }, 1, false);
        }
        expect(lampColour(lantern)).not.toBe(lit);
        expect(downloads).toEqual(failure === 'missing metadata' ? ['/large.glb'] : ['/large.glb', '/medium.glb']);
        lantern.dispose();
    }
);

it('drops an attached core immediately on Low and cancels any pending replacement', async () => {
    const downloads: string[] = [];
    let replacement: AbortSignal | null | undefined;
    const fetch = async (url: RequestInfo | URL, init?: RequestInit) => {
        downloads.push(String(url));
        if (url === '/medium.glb') {
            replacement = init?.signal;
        }
        return new Response('ok');
    };
    const lantern = new ShoreLantern({ files, baseUrl: '/', fetch, parse: async () => createCore(), onLantern: vi.fn(), redraw: vi.fn() });
    lantern.play(start, 2, false);
    await vi.waitFor(() => expect(lantern.root.getObjectByName('Crystal')).toBeDefined());
    lantern.play(start, 1, false);
    lantern.play(near, 0, false);
    expect(lantern.root.getObjectByName('Crystal')).toBeUndefined();
    const lit = lampColour(lantern);
    expect(replacement?.aborted).toBe(true);
    lantern.play({ ...start, tick: 190 }, 0, false);
    expect(lampColour(lantern)).not.toBe(lit);
    expect(downloads).toEqual(['/large.glb', '/medium.glb']);
    lantern.dispose();
});
