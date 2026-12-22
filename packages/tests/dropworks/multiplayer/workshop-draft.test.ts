import {
    describe,
    expect,
    it
} from 'vitest';

import type { DrawingContribution } from '../../../../apps/dropworks/src/drawing/drawing-event.ts';
import { WorkshopDraft } from '../../../../apps/dropworks/src/multiplayer/workshop-draft.ts';
import { createDeviceStore } from './fake-workshop-room.ts';

const roomRef = { applicationId: 'dropworks', workspaceId: 'default', groupId: 'workshop' };
const finish: DrawingContribution = { kind: 'finish', attempt: 2, strokeId: 'ramp', style: 'paint', packed: [120, 340] };

function createDraft(stored: Map<string, WorkshopDraft.Stored>): WorkshopDraft {
    return new WorkshopDraft({ roomRef, store: createDeviceStore(stored) });
}

describe('Dropworks workshop draft', () => {
    it('keeps the edit the host has not confirmed until it is cleared', async () => {
        const draft = createDraft(new Map());
        await draft.writePending(finish);
        expect(draft.readPending()).toEqual(finish);
        await draft.clearPending();
        expect(draft.readPending()).toBeUndefined();
    });

    it('reads a stored value that is not a finish or an undo this build can decode as no draft', async () => {
        const stored = new Map<string, WorkshopDraft.Stored>();
        const draft = createDraft(stored);
        await draft.writePending(finish);
        const [key] = stored.keys();
        const unreadables: readonly WorkshopDraft.Stored[] = [
            { kind: 'finish', strokeId: 'ramp' },
            { kind: 'release', attempt: 2, strokeId: 'ramp' }
        ];
        for (const unreadable of unreadables) {
            stored.set(key, unreadable);
            expect(draft.readPending()).toBeUndefined();
        }
    });
});
