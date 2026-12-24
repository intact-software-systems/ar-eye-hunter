import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { constants, createDeflateRaw } from 'node:zlib';

import {
    APP_VALUE_FIX,
    toRecord,
    toTypeId,
    toUnnested,
    WIRE_FIXES,
    type WireFix,
    type WireMessage,
    type WireValue
} from './wire-fixes.ts';
import type { WireCapture, WireCaptureFrame, WireCaptureMember } from './wire-recorder.ts';

interface WireSizes {
    readonly plain: number;
    /** Deflated with one context for the whole window, which starts empty. */
    readonly context: number;
    /** Deflated with a fresh context for each message. */
    readonly reset: number;
}

const folder = path.resolve(import.meta.dirname, '../../../../tmp/perf/wire');
const captures = await readCaptures(path.join(folder, 'captures'));
const report = [
    '# Wire capture replay',
    '',
    'KiB/s, the median of the repeats with their range. Context deflate starts empty in each window.',
    '',
    ...toOverviewLines(captures, await computeOverview(captures)),
    ...await toFixLines(captures),
    ...toTypeLines(captures),
    ''
].join('\n');
await writeFile(path.join(folder, 'replay.md'), report);
console.log(report);

async function readCaptures(from: string): Promise<readonly WireCapture[]> {
    const names = (await readdir(from)).filter((name) => name.endsWith('.json')).sort();
    return await Promise.all(names.map(async (name) => JSON.parse(await readFile(path.join(from, name), 'utf8'))));
}

async function computeOverview(all: readonly WireCapture[]): Promise<ReadonlyMap<WireCaptureMember, WireSizes>> {
    const sizes = new Map<WireCaptureMember, WireSizes>();
    for (const member of all.flatMap((capture) => capture.members)) {
        sizes.set(member, await computeSizes(readTexts(member, 'received')));
    }
    return sizes;
}

function toOverviewLines(
    all: readonly WireCapture[],
    sizes: ReadonlyMap<WireCaptureMember, WireSizes>
): readonly string[] {
    const rows = toGroups(all).map(({ label, members }) => {
        const toRate = (bytes: (member: WireCaptureMember) => number) =>
            formatRates(members.map(({ member, windowMs }) => toKibPerSecond(bytes(member), windowMs)));
        const sum = (member: WireCaptureMember, key: 'receivedBytes' | 'sentBytes') =>
            member.exchanges.reduce((total, exchange) => total + exchange[key], 0);
        return `| ${label} | ${toRate((member) => sizes.get(member)!.plain)} | ` +
            `${toRate((member) => sizes.get(member)!.reset)} | ${toRate((member) => sizes.get(member)!.context)} | ` +
            `${toRate((member) => computeByteLength(readTexts(member, 'sent')))} | ` +
            `${toRate((member) => sum(member, 'receivedBytes'))} | ${toRate((member) => sum(member, 'sentBytes'))} |`;
    });
    return [
        '## What a member carries now',
        '',
        '| Member | WS received | reset deflate | context deflate | WS sent | HTTP received | HTTP sent |',
        '| --- | --- | --- | --- | --- | --- | --- |',
        ...rows,
        ''
    ];
}

async function toFixLines(all: readonly WireCapture[]): Promise<readonly string[]> {
    const variants: { readonly name: string; readonly fixes: readonly WireFix[]; }[] = [
        { name: 'as captured', fixes: [] },
        ...WIRE_FIXES.map((fix) => ({ name: `only: ${fix.name}`, fixes: [fix] })),
        ...WIRE_FIXES.slice(1).map((fix, index) => ({ name: `+ ${fix.name}`, fixes: WIRE_FIXES.slice(0, index + 2) })),
        { name: `+ ${APP_VALUE_FIX.name}`, fixes: [...WIRE_FIXES, APP_VALUE_FIX] }
    ];
    const lines: string[] = [];
    for (const { label, members } of toGroups(all)) {
        lines.push(`## Fixes: ${label}`, '', '| Variant | plain | reset | context |', '| --- | --- | --- | --- |');
        for (const { name, fixes } of variants) {
            const sizes = await Promise.all(members.map(async ({ member, windowMs }) => ({
                windowMs,
                sizes: await computeSizes(applyFixes(readTexts(member, 'received'), fixes))
            })));
            const toRate = (key: keyof WireSizes) =>
                formatRates(sizes.map((entry) => toKibPerSecond(entry.sizes[key], entry.windowMs)));
            lines.push(`| ${name} | ${toRate('plain')} | ${toRate('reset')} | ${toRate('context')} |`);
        }
        lines.push('');
    }
    return lines;
}

/** Each message type's share, and how much of its payload differs from the one before it on the same type. */
function toTypeLines(all: readonly WireCapture[]): readonly string[] {
    return toGroups(all).flatMap(({ label, members }) => {
        const byType = new Map<string, { count: number; bytes: number; payload: number; changed: number; }>();
        for (const direction of ['received', 'sent'] as const) {
            for (const { member } of members) {
                addTypes(byType, direction, readTexts(member, direction));
            }
        }
        const windowMs = members.reduce((total, member) => total + member.windowMs, 0);
        return [
            `## Types: ${label}`,
            '',
            '| Type | KiB/s | per s | bytes each | payload changed |',
            '| --- | --- | --- | --- | --- |',
            ...[...byType].sort(([, a], [, b]) => b.bytes - a.bytes).map(([type, { count, bytes, payload, changed }]) =>
                `| ${type} | ${toKibPerSecond(bytes, windowMs).toFixed(2)} | ${
                    (count * 1000 / windowMs).toFixed(2)
                } | ` +
                `${Math.round(bytes / count)} | ${payload === 0 ? '-' : `${Math.round(100 * changed / payload)}%`} |`
            ),
            ''
        ];
    });
}

function addTypes(
    byType: Map<string, { count: number; bytes: number; payload: number; changed: number; }>,
    direction: WireCaptureFrame['direction'],
    texts: readonly string[]
): void {
    const previous = new Map<string, ReadonlyMap<string, string>>();
    for (const text of texts) {
        const message = parseMessage(text);
        const type = `${direction} ${message === undefined ? text.split(/[ {]/)[0] : toTypeId(message)}`;
        const total = byType.get(type) ?? { count: 0, bytes: 0, payload: 0, changed: 0 };
        const leaves = toLeaves(toUnnested(toRecord(message?.payload).resource));
        const before = previous.get(type);
        if (before !== undefined) {
            for (const [key, value] of leaves) {
                total.payload += value.length;
                total.changed += before.get(key) === value ? 0 : value.length;
            }
        }
        previous.set(type, leaves);
        byType.set(type, { ...total, count: total.count + 1, bytes: total.bytes + Buffer.byteLength(text) });
    }
}

function toLeaves(value: WireValue, prefix = '', leaves = new Map<string, string>()): ReadonlyMap<string, string> {
    if (value !== null && typeof value === 'object') {
        for (const [key, item] of Object.entries(value)) {
            toLeaves(item, `${prefix}/${key}`, leaves);
        }
        return leaves;
    }
    return leaves.set(prefix, JSON.stringify(value) ?? '');
}

/** A guest's figures are pooled over the room's guests, since each receives the same kinds of traffic. */
function toGroups(all: readonly WireCapture[]): readonly {
    readonly label: string;
    readonly members: readonly { readonly member: WireCaptureMember; readonly windowMs: number; }[];
}[] {
    const groups = new Map<string, { member: WireCaptureMember; windowMs: number; }[]>();
    for (const { scenario, windowMs, members } of all) {
        for (const member of members) {
            const label = `${scenario} ${member.role.replace(/-\d+$/, '')}`;
            groups.set(label, [...groups.get(label) ?? [], { member, windowMs }]);
        }
    }
    return [...groups].map(([label, members]) => ({ label, members }));
}

function applyFixes(texts: readonly string[], fixes: readonly WireFix[]): readonly string[] {
    const messages = texts.map(parseMessage).filter((message) => message !== undefined);
    const others = texts.filter((text) => parseMessage(text) === undefined);
    const rewritten = fixes.reduce<readonly WireMessage[]>((left, fix) => fix.rewrite(left), messages);
    return [...others, ...rewritten.map((message) => JSON.stringify(message))];
}

/** Undefined for a frame that is no ALM message, such as a clock reply. */
function parseMessage(text: string): WireMessage | undefined {
    return text.startsWith('{') ? toRecord(JSON.parse(text)) : undefined;
}

function readTexts(member: WireCaptureMember, direction: WireCaptureFrame['direction']): readonly string[] {
    return member.frames.filter((frame) => frame.direction === direction).map(({ text }) => text);
}

async function computeSizes(texts: readonly string[]): Promise<WireSizes> {
    const fresh = await Promise.all(texts.map((text) => computeDeflatedLength([text])));
    return {
        plain: computeByteLength(texts),
        context: await computeDeflatedLength(texts),
        reset: fresh.reduce((total, length) => total + length, 0)
    };
}

/** Bytes of `permessage-deflate` payloads: each message ends in a sync flush whose last four bytes stay unsent. */
async function computeDeflatedLength(texts: readonly string[]): Promise<number> {
    const deflate = createDeflateRaw({ windowBits: 15 });
    let length = 0;
    deflate.on('data', (chunk: Buffer) => length += chunk.length);
    for (const text of texts) {
        deflate.write(text);
        await new Promise<void>((resolve) => deflate.flush(constants.Z_SYNC_FLUSH, resolve));
        length -= 4;
    }
    deflate.close();
    return length;
}

function computeByteLength(texts: readonly string[]): number {
    return texts.reduce((total, text) => total + Buffer.byteLength(text), 0);
}

function toKibPerSecond(bytes: number, windowMs: number): number {
    return bytes / 1024 / (windowMs / 1000);
}

function formatRates(rates: readonly number[]): string {
    const sorted = rates.toSorted((left, right) => left - right);
    const middle = (sorted.length - 1) / 2;
    const median = (sorted[Math.floor(middle)] + sorted[Math.ceil(middle)]) / 2;
    return `${median.toFixed(2)} (${sorted[0].toFixed(2)}–${sorted.at(-1)!.toFixed(2)})`;
}
