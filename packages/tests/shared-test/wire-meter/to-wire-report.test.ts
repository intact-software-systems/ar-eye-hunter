import { expect, it } from 'vitest';

import { computeWireFigures, type WireFigures } from '@shared-test/wire-meter/compute-wire-figures.ts';
import { toWireReport } from '@shared-test/wire-meter/to-wire-report.ts';

const TEXT = JSON.stringify({ route: { topicId: 'room.note' }, payload: { typeId: 'note', resource: '1' } });
/** As long as TEXT, so that a window's bytes stay the same and only the topic differs. */
const OTHER_TOPIC_TEXT = TEXT.replace('room.note', 'room.chat');
const HEADER_BYTES = 2;

/** Every second frame the host receives is of a topic that does not pace the workload. */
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
            frames: Array.from({ length: frameCount }, (_, index) => ({
                atMs: 1,
                direction: 'received' as const,
                text: index % 2 === 0 ? TEXT : OTHER_TOPIC_TEXT
            })),
            exchanges: [],
            connectionBytes: { received: frameCount * (TEXT.length + HEADER_BYTES), sent: 0 },
            httpConnectionBytes: null
        }, {
            role: 'guest',
            earlierFrames: [],
            frames: [{ atMs: 1, direction: 'received', text: TEXT }],
            exchanges: [],
            connectionBytes: { received: TEXT.length + HEADER_BYTES, sent: 0 },
            httpConnectionBytes: null
        }]
    });
}

function readRow(report: string, start: string): readonly string[] {
    const row = report.split('\n').find((line) => line.startsWith(start));
    return row!.split('|').slice(1, -1).map((cell) => cell.trim());
}

function readPacingRow(report: string, start: string): readonly string[] {
    return readRow(report.split('## Received for each')[1].split('\n## ')[0], start);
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
    expect(readRow(report, '| received | room.note | note').slice(3, 5)).toEqual(['62.50', String(TEXT.length)]);
});

it('gives the sum of the members, which holds between runs where one member of a room does not', async () => {
    const report = toWireReport([await toWindow('off', 1, 100)]);

    expect(readRow(report, '| room all members, off | received').slice(2, 5)).toEqual([
        toKib(101),
        'one run',
        (101 * (TEXT.length + HEADER_BYTES) / 1024).toFixed(2)
    ]);
    expect(report).toContain('An "all members" row is the sum of its members');
});

it.each(
    [
        { compression: 'dedicated', form: 'deflated' },
        { compression: 'shared', form: 'resetDeflated' }
    ] as const
)('states how far the derived bytes are from the proxy of a $compression connection', async ({ compression, form }) => {
    const compressed = await toWindow(compression, 1, 4);
    const [host] = compressed.members;
    const { captured } = host.directions.received;
    const connectionByteLength = captured[form] * 2;
    const received = { ...host.directions.received, connectionByteLength };
    const report = toWireReport([
        { ...compressed, members: [{ ...host, directions: { ...host.directions, received } }] },
        await toWindow('off', 1, 4)
    ]);

    expect(readRow(report, `| room host, ${compression} | received`).at(-2)).toBe('-50.0%');
    expect(readRow(report, '| room host, off | received').at(-2)).toBe('-');
});

it('gives the bytes a member received for each message of the topic that paces the workload', async () => {
    const report = toWireReport([await toWindow('off', 1, 100), await toWindow('off', 2, 150)]);
    const unpaced = { ...await toWindow('off', 1, 100), pacingTopicId: null };
    // Half of the frames are of the pacing topic, so each stands for the bytes of two.
    const toCell = (frameByteLength: number) => {
        const byteLength = 2 * frameByteLength;
        return `${byteLength} (${byteLength}–${byteLength})`;
    };

    expect(readPacingRow(report, '| Member')).toEqual([
        'Member',
        'Topic',
        'Messages, by run',
        'Before compression (Measured)',
        'Runs apart',
        'On the wire (Measured)',
        'Runs apart',
        'Platform levels as values, before compression (Derived)',
        'Runs apart'
    ]);
    expect(readPacingRow(report, '| room host, off')).toEqual([
        'room host, off',
        'room.note',
        '50, 75',
        toCell(TEXT.length),
        '0.0%',
        toCell(TEXT.length + HEADER_BYTES),
        '0.0%',
        toCell(TEXT.length - '""'.length),
        '0.0%'
    ]);
    expect(toWireReport([unpaced])).not.toContain('## Received for each');
});

it('keeps the row of a member that received no message of the pacing topic in one run, without figures', async () => {
    const report = toWireReport([await toWindow('off', 1, 0), await toWindow('off', 2, 100)]);

    expect(readPacingRow(report, '| room host, off')).toEqual([
        'room host, off',
        'room.note',
        '0, 50',
        ...Array.from({ length: 6 }, () => '-')
    ]);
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
