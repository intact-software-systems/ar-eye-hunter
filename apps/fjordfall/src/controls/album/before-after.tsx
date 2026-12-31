import { useLayoutEffect, useRef, useState } from 'react';

import { GRID_SIZE, type Sketch } from '../../drawing/extrusion.ts';
import type { LibraryVersion } from '../../library/library-version.ts';
import type { Postcard } from './device-album.ts';

interface Choice {
    readonly name: string;
    readonly source: Postcard | Sketch;
}

export function beforeChoices(cards: readonly Postcard[], after: Postcard, versions: readonly LibraryVersion[]) {
    const choices: Choice[] = [];
    cards.forEach((card, i) => {
        if (card !== after) {
            choices.push({ name: 'Postcard ' + (i + 1) + ' ' + (card.page?.caption ?? ''), source: card });
        }
    });
    const seen = new Map<string, number>();
    for (const { world, kind } of versions) {
        if (kind !== 'Creation' && kind !== 'Draft') {
            continue;
        }
        const source = kind === 'Draft' && world.sketch.grid.some(Boolean) ? world.sketch : world.objects[0]?.sketch;
        if (source?.grid.some(Boolean)) {
            const count = (seen.get(world.name) ?? 0) + 1;
            seen.set(world.name, count);
            choices.push({ name: 'Sketch · ' + world.name + (count > 1 ? ' (' + count + ')' : ''), source });
        }
    }
    return choices;
}

interface Props {
    readonly choices: readonly Choice[];
    readonly card: Postcard;
    readonly busy: boolean;
    readonly cancel: () => void;
    readonly save: (canvas: HTMLCanvasElement) => void;
}

export function BeforeAfter({ choices, card, busy, cancel, save }: Props) {
    const [index, pick] = useState(0);
    const [status, set] = useState<'pending' | 'ready' | 'failed'>('pending');
    const preview = useRef<HTMLCanvasElement>(null);
    const before = (choices[index] ?? choices[0]).source;
    useLayoutEffect(() => {
        let current = true;
        set('pending');
        const pen = preview.current!.getContext('2d')!;
        pen.fillStyle = '#fff9ea';
        pen.fillRect(0, 0, 1200, 600);
        async function paint(source: Choice['source'], x: number) {
            if ('grid' in source) {
                const size = Math.floor(580 / GRID_SIZE);
                const start = (600 - size * GRID_SIZE) / 2;
                source.grid.forEach((ink, pixel) => {
                    if (!ink) {
                        return;
                    }
                    pen.fillStyle = source.palette[ink - 1].colour;
                    pen.fillRect(
                        start + (pixel % GRID_SIZE) * size,
                        start + Math.floor(pixel / GRID_SIZE) * size,
                        size,
                        size
                    );
                });
                return;
            }
            const bitmap = await createImageBitmap(new Blob([source.png], { type: 'image/png' }));
            const scale = 576 / Math.max(bitmap.width, bitmap.height);
            const w = bitmap.width * scale;
            const h = bitmap.height * scale;
            if (current) {
                pen.drawImage(bitmap, x + (600 - w) / 2, (600 - h) / 2, w, h);
            }
            bitmap.close();
        }
        Promise.all([paint(before, 0), paint(card, 600)]).then(
            () => current && set('ready'),
            () => current && set('failed')
        );
        return () => {
            current = false;
        };
    }, [before, card]);
    return (
        <>
            <canvas className="pair-preview" ref={preview} aria-label="Before and after" width={1200} height={600} />
            <label>
                Before<select aria-label="Before" disabled={busy} value={index} onChange={(e) => pick(+e.target.value)}>
                    {choices.map(({ name }, i) => <option key={i} value={i}>{name}</option>)}
                </select>
            </label>
            {status === 'failed' && <p role="alert">Cannot open this picture.</p>}
            <button disabled={busy || status !== 'ready'} onClick={() => save(preview.current!)}>Save pair</button>
            <button disabled={busy} onClick={cancel}>Cancel</button>
        </>
    );
}
