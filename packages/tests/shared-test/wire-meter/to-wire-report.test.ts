import { expect, it } from 'vitest';

import { computeWireFigures, type WireFigures } from '@shared-test/wire-meter/compute-wire-figures.ts';
import { toWireReport } from '@shared-test/wire-meter/to-wire-report.ts';

const TEXT = JSON.stringify({ route: { topicId: 'room.note' }, payload: { typeId: 'note', resource: '1' } });
const HEADER_BYTES = 2;

function toWindow(compression: string, run: number, frameCount: number): Promise<WireFigures> {
    return computeWireFigures({
        workload: 'room',
        compression,
        run,
        windowMs: 1_000,
        serverBytesByTopicId: { 'room.note': frameCount * TEXT.length / 2 },
        members: [{
            role: 'host',
            frames: Array.from({ length: frameCount }, () => ({ atMs: 1, direction: 'received' as const, text: TEXT })),
            exchanges: [],
            connectionBytes: { received: frameCount * (TEXT.length + HEADER_BYTES), sent: 0 }
        }]
    });
}

function readRow(report: string, start: string): readonly string[] {
    const row = report.split('\n').find((line) => line.startsWith(start));
    return row!.split('|').slice(1, -1).map((cell) => cell.trim());
}

it('states how far the server counter and the proxy are from the frames the browsers received', async () => {
    const report = toWireReport([await toWindow('off', 1, 4), await toWindow('dedicated', 1, 4)]);

    expect(readRow(report, '| room | off | 1')).toEqual([
        'room',
        'off',
        '1',
        String(2 * TEXT.length),
        String(4 * TEXT.length),
        '-50.0%',
        '0.0%',
        '-'
    ]);
    // Compressed bytes are not the frames' own, so nothing is compared.
    expect(readRow(report, '| room | dedicated | 1').slice(-2)).toEqual(['-', '-']);
});

it('gives a member the mean of its runs with their range and how far apart they are', async () => {
    const report = toWireReport([await toWindow('off', 1, 100), await toWindow('off', 2, 150)]);
    const toKib = (frameCount: number) => (frameCount * TEXT.length / 1024).toFixed(2);

    expect(readRow(report, '| room host, off | received').slice(2, 4)).toEqual([
        `${toKib(125)} (${toKib(100)}–${toKib(150)})`,
        '50.0%'
    ]);
    expect(readRow(report, '| received | room.note | note').slice(3, 5)).toEqual(['125.00', String(TEXT.length)]);
});
