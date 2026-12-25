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
        serverCompressesFromCharacters: 0,
        pacingTopicId: 'room.note',
        members: [{
            role: 'host',
            earlierFrames: [],
            frames: Array.from({ length: frameCount }, () => ({ atMs: 1, direction: 'received' as const, text: TEXT })),
            exchanges: [],
            connectionBytes: { received: frameCount * (TEXT.length + HEADER_BYTES), sent: 0 }
        }, {
            role: 'guest',
            earlierFrames: [],
            frames: [{ atMs: 1, direction: 'received', text: TEXT }],
            exchanges: [],
            connectionBytes: { received: TEXT.length + HEADER_BYTES, sent: 0 }
        }]
    });
}

function readRow(report: string, start: string): readonly string[] {
    const row = report.split('\n').find((line) => line.startsWith(start));
    return row!.split('|').slice(1, -1).map((cell) => cell.trim());
}

function toKib(frameCount: number): string {
    return (frameCount * TEXT.length / 1024).toFixed(2);
}

it('states how far the server counter and the proxy are from the frames the browsers received', async () => {
    const report = toWireReport([await toWindow('off', 1, 4), await toWindow('dedicated', 1, 4)]);

    expect(readRow(report, '| room | off | 1')).toEqual([
        'room',
        'off',
        '1',
        String(2 * TEXT.length),
        String(5 * TEXT.length),
        '-60.0%',
        '0.0%',
        '-'
    ]);
    // Compressed bytes are not the frames' own, so nothing is compared.
    expect(readRow(report, '| room | dedicated | 1').slice(-2)).toEqual(['-', '-']);
});

it('gives a member the mean of its runs with their range and how far apart they are', async () => {
    const report = toWireReport([await toWindow('off', 1, 100), await toWindow('off', 2, 150)]);

    expect(readRow(report, '| room host, off | received').slice(2, 4)).toEqual([
        `${toKib(125)} (${toKib(100)}–${toKib(150)})`,
        '50.0%'
    ]);
    expect(readRow(report, '| received | room.note | note').slice(3, 5)).toEqual(['125.00', String(TEXT.length)]);
});

it('gives the sum of the members, which holds between runs where one member of a room does not', async () => {
    const report = toWireReport([await toWindow('off', 1, 100)]);

    expect(readRow(report, '| room all members, off | received').slice(2, 5)).toEqual([
        toKib(101),
        'one run',
        (101 * (TEXT.length + HEADER_BYTES) / 1024).toFixed(2)
    ]);
});

it('states how far the derived bytes are from the proxy where the connection compressed', async () => {
    const compressed = await toWindow('dedicated', 1, 4);
    const [host] = compressed.members;
    const { captured } = host.directions.received;
    const connectionByteLength = captured.deflated * 2;
    const received = { ...host.directions.received, connectionByteLength };
    const report = toWireReport([
        { ...compressed, members: [{ ...host, directions: { ...host.directions, received } }] },
        await toWindow('off', 1, 4)
    ]);

    expect(readRow(report, '| room host, dedicated | received').at(-2)).toBe('-50.0%');
    expect(readRow(report, '| room host, off | received').at(-2)).toBe('-');
});

it('gives the bytes a member received for each message of the topic that paces the workload', async () => {
    const byMessage = (report: string) => readRow(report.split('## Received for each')[1], '| room host, off');
    const unpaced = { ...await toWindow('off', 1, 100), pacingTopicId: null };
    const unnestedLength = TEXT.length - '""'.length;

    expect(byMessage(toWireReport([await toWindow('off', 1, 100), await toWindow('off', 2, 150)]))).toEqual([
        'room host, off',
        'room.note',
        '100, 150',
        `${TEXT.length} (${TEXT.length}–${TEXT.length})`,
        '0.0%',
        `${TEXT.length + HEADER_BYTES} (${TEXT.length + HEADER_BYTES}–${TEXT.length + HEADER_BYTES})`,
        '0.0%',
        `${unnestedLength} (${unnestedLength}–${unnestedLength})`,
        '0.0%'
    ]);
    expect(toWireReport([unpaced])).not.toContain('## Received for each');
});

it('gives every form of the nested text with one context and with a fresh one', async () => {
    const window = await toWindow('off', 1, 1_000);
    const { captured, platformUnnested, fullyUnnested } = window.members[0].directions.received;

    expect(readRow(toWireReport([window]).split('## What JSON text')[1], '| room host, off').slice(1)).toEqual(
        [captured, platformUnnested, fullyUnnested]
            .flatMap(({ plain, deflated, resetDeflated }) => [plain, deflated, resetDeflated])
            .map((byteLength) => (byteLength / 1024).toFixed(2))
    );
});
