import { toBase64Url } from '@shared/encoding/base64url.ts';

import type { Proposal } from '../room-document.ts';
import { packetLimit, transferLimit } from './world-packet.ts';

export interface Manifest {
    readonly count: number;
    readonly digest: string;
}
export interface ProposalChunk extends Proposal {
    readonly index: number;
    readonly manifest: Manifest;
}
export function revisionDigest(head: { revision: number; epoch: number; author: string; data: string; }) {
    return checksum(JSON.stringify([head.epoch, head.revision, head.author, head.data]));
}
async function checksum(data: string) {
    return toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data))));
}
export async function splitTransfer(data: string) {
    if (!data || data.length > transferLimit) {
        throw new Error('Room transfer exceeds limit.');
    }
    const chunks: string[] = [];
    for (let i = 0; i < data.length; i += packetLimit) {
        chunks.push(data.slice(i, i + packetLimit));
    }
    return { manifest: { count: chunks.length, digest: await checksum(data) }, chunks };
}
export async function combineTransfer(manifest: Manifest, chunks: readonly string[]) {
    if (
        !Number.isInteger(manifest.count) || manifest.count < 1 || manifest.count > transferLimit / packetLimit ||
        manifest.count !== chunks.length
    ) {
        return;
    }
    for (const [index, chunk] of chunks.entries()) {
        if (
            typeof chunk !== 'string' || !chunk || chunk.length > packetLimit ||
            (index < chunks.length - 1 && chunk.length !== packetLimit)
        ) {
            return;
        }
    }
    const data = chunks.join('');
    if (await checksum(data) === manifest.digest) {
        return data;
    }
}
interface Assembly {
    readonly part: ProposalChunk;
    readonly pieces: Map<number, string>;
}
export class ProposalInbox {
    private readonly pending = new Map<string, Assembly>();
    clear() {
        this.pending.clear();
    }
    async add(account: string, part: ProposalChunk): Promise<Proposal | undefined> {
        const { manifest, index, base, id } = part;
        if (
            index < 0 || index >= manifest.count || manifest.count > transferLimit / packetLimit ||
            part.data.length > packetLimit
        ) {
            return;
        }
        let entry = this.pending.get(account);
        if (!entry || entry.part.id !== id) {
            if (this.pending.size >= 16 && !entry) {
                return;
            }
            entry = { part, pieces: new Map() };
            this.pending.set(account, entry);
        }
        if (
            entry.part.manifest.digest !== manifest.digest || entry.part.manifest.count !== manifest.count ||
            entry.part.base !== base || entry.part.lease !== part.lease
        ) {
            return;
        }
        entry.pieces.set(index, part.data);
        if (entry.pieces.size !== manifest.count) {
            return;
        }
        this.pending.delete(account);
        const data = await combineTransfer(
            manifest,
            Array.from({ length: manifest.count }, (_, index) => entry.pieces.get(index)!)
        );
        if (data) {
            return { id, base, data, ...(part.lease ? { lease: part.lease } : {}) };
        }
    }
}
