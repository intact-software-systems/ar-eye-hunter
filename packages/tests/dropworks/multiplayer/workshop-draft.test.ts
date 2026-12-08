import {
    describe,
    expect,
    it
} from 'vitest';

import { MAX_STROKE_POINTS } from '../../../../apps/dropworks/src/drawing/ink.ts';
import { WorkshopDraft } from '../../../../apps/dropworks/src/multiplayer/workshop-draft.ts';

const roomRef = { applicationId: 'dropworks', workspaceId: 'default', groupId: 'workshop' };
const finish = { kind: 'finish', attempt: 2, strokeId: 'ramp', style: 'paint', packed: [120, 340] };

/** The device store: a map that answers reads from memory, as Rallar Data does once hydrated. */
function createDraft(stored: Map<string, unknown>): WorkshopDraft {
    return new WorkshopDraft({
        roomRef,
        store: {
            read: (key) => stored.get(key),
            set: async (key, value) => {
                stored.set(key, value);
            },
            delete: async (key) => stored.delete(key),
            close: async () => true
        }
    });
}

describe('Dropworks workshop draft', () => {
    it('keeps the edit the host has not confirmed until it is cleared', async () => {
        const draft = createDraft(new Map());
        expect((await draft.writePending(finish)).right).toEqual(finish);
        expect(draft.readPending()).toEqual(finish);
        await draft.clearPending();
        expect(draft.readPending()).toBeUndefined();
    });

    it('refuses to keep an edit the host could never accept and reads an unreadable stored value as no draft', async () => {
        const stored = new Map<string, unknown>();
        const draft = createDraft(stored);
        const oversized = { ...finish, packed: Array.from({ length: MAX_STROKE_POINTS * 2 + 2 }, () => 100) };
        expect((await draft.writePending(oversized)).left).toBe('malformed-event');
        expect((await draft.writePending({ kind: 'release', attempt: 2, strokeId: 'ramp' })).left).toBe('malformed-event');
        expect(stored.size).toBe(0);
        await draft.writePending(finish);
        for (const key of stored.keys()) {
            stored.set(key, { kind: 'finish', strokeId: 'ramp' });
        }
        expect(draft.readPending()).toBeUndefined();
    });
});
