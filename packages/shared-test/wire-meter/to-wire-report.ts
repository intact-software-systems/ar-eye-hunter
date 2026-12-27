import { computeSum } from './compute-sum.ts';
import type {
    WireDirectionFigures,
    WireFigures,
    WireHttpFigures,
    WireMemberFigures,
    WireMessageFigures,
    WireStreamFigures
} from './compute-wire-figures.ts';
import type { WireDirection } from './wire-window.ts';

interface WindowRun {
    readonly window: WireFigures;
    /** One member, or every member of the window for a row that sums them. */
    readonly members: readonly WireMemberFigures[];
}

interface RunGroup {
    readonly label: string;
    readonly runs: readonly WindowRun[];
}

interface NamedMembers {
    readonly name: string;
    readonly members: readonly WireMemberFigures[];
}

const DIRECTIONS: readonly WireDirection[] = ['received', 'sent'];

/** The report of every measured window. A figure is the mean of its runs, with the lowest and the highest. */
export function toWireReport(windows: readonly WireFigures[]): string {
    const groups = toRunGroups(
        windows,
        ({ members }) => members.map((member) => ({ name: member.role, members: [member] }))
    );
    const roomGroups = toRunGroups(windows, ({ members }) => [{ name: 'all members', members }]);
    return [
        '# Rallar on the wire: measured traffic',
        '',
        'Rates are KiB/s: the mean of the runs, with their range. An "all members" row is the sum of its members, any ' +
        'other row is one member. **Measured** was counted on a running system. **Derived** was computed from the ' +
        'recorded frames. The compressed ones count the frame headers, as the wire does, and use the sender\'s zlib: ' +
        'Bun\'s for what the server sends, Node\'s for what a browser sends. One context is kept since the connection ' +
        'opened, so it holds what came before the window.',
        '',
        ...toAgreementLines(windows),
        ...toMemberLines([...groups, ...roomGroups]),
        ...toPacingMessageLines(groups),
        ...toHttpLines(groups),
        ...toNestingLines(groups),
        ...groups.flatMap(toMessageLines)
    ].join('\n');
}

/** Whether two instruments that count the same bytes agree. The proxy holds the frame bytes only without compression. */
function toAgreementLines(windows: readonly WireFigures[]): readonly string[] {
    const rows = windows.map((window) => {
        const serverBytes = computeSum(Object.values(window.serverBytesByTopicId));
        const browserBytes = computeSum(window.members.map(({ directions }) => directions.received.captured.plain));
        return toRow([
            window.workload,
            window.compression,
            String(window.run),
            String(serverBytes),
            String(browserBytes),
            formatDifference(serverBytes, browserBytes),
            ...DIRECTIONS.map((direction) => formatProxyDifference(window, direction))
        ]);
    });
    return [
        '## Do the instruments agree (Measured)',
        '',
        ...toTableHead([
            'Workload',
            'Compression',
            'Run',
            'Server egress, B',
            'Browser ingress, B',
            'Server against browser',
            'Proxy against frames, received',
            'Proxy against frames, sent'
        ]),
        ...rows,
        ''
    ];
}

function formatProxyDifference(window: WireFigures, direction: WireDirection): string {
    if (window.compression !== 'off') {
        return '-';
    }
    const figures = window.members.map(({ directions }) => directions[direction]);
    return formatDifference(
        computeSum(figures.map(({ connectionByteLength }) => connectionByteLength)),
        computeSum(figures.map(({ captured, headerByteLength }) => captured.plain + headerByteLength))
    );
}

function toMemberLines(groups: readonly RunGroup[]): readonly string[] {
    return [
        '## What a member carries over its WebSocket',
        '',
        ...toTableHead([
            'Member',
            'Direction',
            'Before compression (Measured)',
            'Runs apart',
            'On the wire (Measured)',
            'One context (Derived)',
            'Derived against the wire',
            'Reset per message (Derived)'
        ]),
        ...groups.flatMap(({ label, runs }) =>
            DIRECTIONS.map((direction) => {
                const toDirectionRates = (toBytes: (figures: WireDirectionFigures) => number) =>
                    toRates(runs, ({ directions }) => toBytes(directions[direction]));
                const plainRates = toDirectionRates(({ captured }) => captured.plain);
                return toRow([
                    label,
                    direction,
                    formatRates(plainRates),
                    formatSpread(plainRates),
                    formatRates(toDirectionRates(({ connectionByteLength }) => connectionByteLength)),
                    formatRates(toDirectionRates(({ captured }) => captured.deflated)),
                    formatDerivedDifference(runs, direction),
                    formatRates(toDirectionRates(({ captured }) => captured.resetDeflated))
                ]);
            })
        ),
        ''
    ];
}

/** Only a compressed connection's bytes compare with derived ones, and `shared` resets its context per message. */
function formatDerivedDifference(runs: readonly WindowRun[], direction: WireDirection): string {
    const { compression } = runs[0].window;
    if (compression === 'off') {
        return '-';
    }
    const form = compression === 'shared' ? 'resetDeflated' : 'deflated';
    const figures = runs.flatMap(({ members }) => members.map(({ directions }) => directions[direction]));
    return formatDifference(
        computeSum(figures.map(({ captured }) => captured[form])),
        computeSum(figures.map(({ connectionByteLength }) => connectionByteLength))
    );
}

/** A workload whose pace changes from run to run compares per message of the topic that paces it. */
function toPacingMessageLines(groups: readonly RunGroup[]): readonly string[] {
    const rows = groups.flatMap(({ label, runs }) => {
        const { pacingTopicId } = runs[0].window;
        if (pacingTopicId === null) {
            return [];
        }
        const counts = runs.map(({ members }) => computeReceivedCount(members, pacingTopicId));
        const toCells = (toBytes: (received: WireDirectionFigures) => number) => {
            if (counts.includes(0)) {
                return ['-', '-'];
            }
            const bytesPerMessage = runs.map(({ members }, index) =>
                computeSum(members.map(({ directions }) => toBytes(directions.received))) / counts[index]
            );
            return [
                formatRange(bytesPerMessage, (byteLength) => String(Math.round(byteLength))),
                formatSpread(bytesPerMessage)
            ];
        };
        return [toRow([
            label,
            pacingTopicId,
            counts.join(', '),
            ...toCells(({ captured }) => captured.plain),
            ...toCells(({ connectionByteLength }) => connectionByteLength),
            ...toCells(({ platformUnnested }) => platformUnnested.plain)
        ])];
    });
    return rows.length === 0 ? [] : [
        '## Received for each message of the pacing topic, B',
        '',
        'Everything the member received over its WebSocket, divided by the messages of that topic it received.',
        '',
        ...toTableHead([
            'Member',
            'Topic',
            'Messages, by run',
            'Before compression (Measured)',
            'Runs apart',
            'On the wire (Measured)',
            'Runs apart',
            'Platform levels as values, before compression (Derived)',
            'Runs apart'
        ]),
        ...rows,
        ''
    ];
}

function computeReceivedCount(members: readonly WireMemberFigures[], topicId: string): number {
    const messages = members.flatMap(({ directions }) => directions.received.messages);
    return computeSum(messages.filter((message) => message.topicId === topicId).map(({ count }) => count));
}

function toHttpLines(groups: readonly RunGroup[]): readonly string[] {
    return [
        '## What a member carries over HTTP (Measured)',
        '',
        ...toTableHead([
            'Member',
            'All received',
            'All sent',
            'Heartbeats received',
            'Heartbeats in all runs',
            'Bytes per heartbeat response'
        ]),
        ...groups.map(({ label, runs }) => {
            const toRate = (toBytes: (member: WireMemberFigures) => number) => formatRates(toRates(runs, toBytes));
            const heartbeats = runs.flatMap(({ members }) => members.map((member) => member.heartbeats));
            return toRow([
                label,
                toRate(({ http }) => http.receivedBytes),
                toRate(({ http }) => http.sentBytes),
                toRate((member) => member.heartbeats.receivedBytes),
                String(computeSum(heartbeats.map(({ count }) => count))),
                formatBytesEach(heartbeats)
            ]);
        }),
        ''
    ];
}

/** RW5: the platform can undo only the levels it adds, so what the app's own levels cost stands beside it. */
function toNestingLines(groups: readonly RunGroup[]): readonly string[] {
    const toCells = (runs: readonly WindowRun[], toStream: (received: WireDirectionFigures) => WireStreamFigures) =>
        (['plain', 'deflated', 'resetDeflated'] as const).map((form) =>
            formatRates(toRates(runs, ({ directions }) => toStream(directions.received)[form]))
        );
    return [
        '## What JSON text inside JSON text costs, received (Derived)',
        '',
        ...toTableHead([
            'Member',
            ...['As sent', 'Platform levels as values', 'All levels as values']
                .flatMap((form) => [form, `${form}, one context`, `${form}, reset per message`])
        ]),
        ...groups.map(({ label, runs }) =>
            toRow([
                label,
                ...toCells(runs, ({ captured }) => captured),
                ...toCells(runs, ({ platformUnnested }) => platformUnnested),
                ...toCells(runs, ({ fullyUnnested }) => fullyUnnested)
            ])
        ),
        ''
    ];
}

function toMessageLines({ label, runs }: RunGroup): readonly string[] {
    const seconds = computeSum(runs.map(({ window }) => window.windowMs)) / 1000;
    return [
        `## Messages: ${label}`,
        '',
        ...toTableHead([
            'Direction',
            'Topic',
            'Type',
            'Per second',
            'Bytes each',
            'KiB/s (Measured)',
            'KiB/s, one context (Derived)'
        ]),
        ...DIRECTIONS.flatMap((direction) =>
            toMessageTotals(runs, direction).map(({ topicId, typeId, count, byteLength, deflatedByteLength }) =>
                toRow([
                    direction,
                    topicId ?? '-',
                    typeId,
                    (count / seconds).toFixed(2),
                    String(Math.round(byteLength / count)),
                    toKib(byteLength / seconds),
                    toKib(deflatedByteLength / seconds)
                ])
            )
        ),
        ''
    ];
}

function toMessageTotals(runs: readonly WindowRun[], direction: WireDirection): readonly WireMessageFigures[] {
    const totals = new Map<string, WireMessageFigures>();
    for (
        const message of runs.flatMap(({ members }) =>
            members.flatMap((member) => member.directions[direction].messages)
        )
    ) {
        const key = JSON.stringify([message.topicId, message.typeId]);
        const total = totals.get(key) ?? { ...message, count: 0, byteLength: 0, deflatedByteLength: 0 };
        totals.set(key, {
            ...total,
            count: total.count + message.count,
            byteLength: total.byteLength + message.byteLength,
            deflatedByteLength: total.deflatedByteLength + message.deflatedByteLength
        });
    }
    return [...totals.values()].toSorted((left, right) => right.byteLength - left.byteLength);
}

function toRunGroups(
    windows: readonly WireFigures[],
    toNamedMembers: (window: WireFigures) => readonly NamedMembers[]
): readonly RunGroup[] {
    const runsByLabel = new Map<string, WindowRun[]>();
    for (const window of windows) {
        for (const { name, members } of toNamedMembers(window)) {
            const label = `${window.workload} ${name}, ${window.compression}`;
            runsByLabel.set(label, [...runsByLabel.get(label) ?? [], { window, members }]);
        }
    }
    return [...runsByLabel].map(([label, runs]) => ({ label, runs }));
}

function toRates(runs: readonly WindowRun[], toBytes: (member: WireMemberFigures) => number): readonly number[] {
    return runs.map(({ window, members }) => computeSum(members.map(toBytes)) / (window.windowMs / 1000));
}

function formatRates(bytesPerSecond: readonly number[]): string {
    return formatRange(bytesPerSecond, toKib);
}

function formatRange(values: readonly number[], format: (value: number) => string): string {
    const mean = format(computeSum(values) / values.length);
    return values.length === 1 ? mean : `${mean} (${format(Math.min(...values))}–${format(Math.max(...values))})`;
}

function formatSpread(rates: readonly number[]): string {
    return rates.length === 1 ? 'one run' : formatDifference(Math.max(...rates), Math.min(...rates));
}

function formatBytesEach(exchanges: readonly WireHttpFigures[]): string {
    const count = computeSum(exchanges.map((exchange) => exchange.count));
    return count === 0
        ? '-'
        : String(Math.round(computeSum(exchanges.map(({ receivedBytes }) => receivedBytes)) / count));
}

function formatDifference(value: number, reference: number): string {
    return reference === 0 ? '-' : `${(100 * (value - reference) / reference).toFixed(1)}%`;
}

function toKib(byteLength: number): string {
    return (byteLength / 1024).toFixed(2);
}

function toTableHead(columns: readonly string[]): readonly string[] {
    return [toRow(columns), toRow(columns.map(() => '---'))];
}

function toRow(cells: readonly string[]): string {
    return `| ${cells.join(' | ')} |`;
}
