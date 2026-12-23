import {
    describe,
    expect,
    it
} from 'vitest';

import type { DrawingContribution } from '../../../../apps/dropworks/src/drawing/drawing-event.ts';
import { WorkshopDrafts } from '../../../../apps/dropworks/src/multiplayer/workshop-drafts.ts';
import { createDeviceStore } from './fake-workshop-room.ts';

const roomRef = { applicationId: 'dropworks', workspaceId: 'default', groupId: 'workshop' };
const finish: DrawingContribution = { kind: 'finish', attempt: 2, strokeId: 'ramp', style: 'paint', packed: [120, 340] };

function createDrafts(stored: Map<string, WorkshopDrafts.Stored>): WorkshopDrafts {
    return new WorkshopDrafts({ roomRef, store: createDeviceStore(stored) });
}

describe('Dropworks workshop drafts', () => {
    it('keeps every edit the host has not confirmed, in order and across a reload, until each is removed', async () => {
        const stored = new Map<string, WorkshopDrafts.Stored>();
        const drafts = createDrafts(stored);
        const undo: DrawingContribution = { kind: 'undo', attempt: 2, strokeId: 'ramp' };
        const second: DrawingContribution = { ...finish, strokeId: 'hook' };
        await Promise.all([undo, finish, second].map((edit) => drafts.append(edit)));
        expect(createDrafts(stored).getAll()).toEqual([undo, finish, second]);
        await drafts.remove(undo);
        expect(createDrafts(stored).getAll()).toEqual([finish, second]);
        await drafts.remove(finish);
        await drafts.remove(second);
        expect(drafts.getAll()).toEqual([]);
        expect(stored.size).toBe(0);
    });

    it('keeps an edit from the moment it is made, before the device has stored it', () => {
        const drafts = createDrafts(new Map());
        void drafts.append(finish);
        expect(drafts.getAll()).toEqual([finish]);
    });

    it('reads a stored value or entry this build cannot decode as no draft', async () => {
        const stored = new Map<string, WorkshopDrafts.Stored>();
        await createDrafts(stored).append(finish);
        const [key] = stored.keys();
        const unreadables: readonly WorkshopDrafts.Stored[] = [
            { kind: 'finish', strokeId: 'ramp' },
            [{ kind: 'finish', strokeId: 'ramp' }],
            [{ kind: 'release', attempt: 2, strokeId: 'ramp' }]
        ];
        for (const unreadable of unreadables) {
            stored.set(key, unreadable);
            expect(createDrafts(stored).getAll()).toEqual([]);
        }
    });
});
