import { type Proposal } from '../room-document.ts';
import type { RoomSession } from '../room-session.ts';
import { splitTransfer } from './transfer.ts';
import { packetLimit } from './world-packet.ts';

export async function submitProposal(room: RoomSession, proposal: Proposal) {
    const intent = { kind: 'edit', round: room.round, proposal } as const;
    if (room.host) {
        const result = await room.command(room.identity.own, intent);
        if (result) {
            room.edits.verdict(result);
        }
    }
    else {
        if (proposal.data.length > packetLimit) {
            const { manifest, chunks } = await splitTransfer(proposal.data);
            for (const [index, data] of chunks.entries()) {
                const result = await room.link.command({
                    kind: 'chunk',
                    round: intent.round,
                    part: { ...proposal, data, index, manifest }
                });
                if (result.status !== 'sent') {
                    throw new Error('Edit interrupted.');
                }
            }
            return;
        }
        const result = await room.link.command(intent);
        if (result.status !== 'sent') {
            throw new Error('Edit not delivered.');
        }
    }
}
