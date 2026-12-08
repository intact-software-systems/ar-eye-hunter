import {
    describe,
    expect,
    it
} from 'vitest';

import type { DrawingInk } from '../../../../apps/dropworks/src/drawing/ink.ts';
import { WorkshopInput } from '../../../../apps/dropworks/src/multiplayer/workshop-input.ts';

const ink: DrawingInk = { style: 'chalk', packed: [100, 200] };

describe('Dropworks workshop input', () => {
    it('reserves nothing for a cancelled queued pointer, and Ready waits for the first finish', async () => {
        const finish = Promise.withResolvers<void>();
        const events: string[] = [];
        const input = new WorkshopInput({
            reserve: async (strokeId) => {
                events.push('reserve ' + strokeId);
            },
            settle: async (strokeId, settled) => {
                events.push('finish ' + strokeId + ' ' + settled?.style);
                await finish.promise;
            },
            changed: () => {},
            problem: (message) => {
                throw new Error(message);
            }
        });
        const first = input.beginStroke();
        if (first === undefined) {
            throw new Error('Expected the first pointer to be captured.');
        }
        const committed = input.endStroke(ink, first);
        await first.granted;
        const queued = input.beginStroke();
        if (queued === undefined) {
            throw new Error('Expected a queued pointer to be captured.');
        }
        const cancellation = input.endStroke(null, queued);
        await input.act('ready', async () => {
            events.push('ready');
        });
        expect(events).toEqual(['reserve ' + first.strokeId, 'finish ' + first.strokeId + ' chalk']);
        finish.resolve();
        await Promise.all([committed, cancellation]);
        expect(await queued.granted).toBe(false);
        await input.act('ready', async () => {
            events.push('ready');
        });
        expect(input.pending).toBeNull();
        expect(events).toEqual(['reserve ' + first.strokeId, 'finish ' + first.strokeId + ' chalk', 'ready']);
    });

    it('reports a refused reservation against its stroke and lets the next pointer start', async () => {
        const problems: string[] = [];
        const input = new WorkshopInput({
            reserve: async () => {
                throw new Error('Board full or reservation unavailable');
            },
            settle: async () => {},
            changed: () => {},
            problem: (message, strokeId) => problems.push(strokeId === undefined ? message : strokeId + ': ' + message)
        });
        const refused = input.beginStroke();
        await expect(refused?.granted).rejects.toThrow('Board full');
        expect(problems).toEqual([refused?.strokeId + ': Board full or reservation unavailable']);
        expect(input.pending).toBeNull();
        expect(input.beginStroke()).toBeDefined();
    });
});
