import {
    describe,
    expect,
    it
} from 'vitest';

import { Either } from '@shared/resilience/Either.ts';

import type { DrawingInk } from '../../../../apps/dropworks/src/drawing/ink.ts';
import { WorkshopInput } from '../../../../apps/dropworks/src/multiplayer/workshop-input.ts';

const ink: DrawingInk = { style: 'chalk', packed: [100, 200] };
const taken: WorkshopInput.Outcome = Either.ofRight(null);

/** A seat whose finished strokes are only handed on. */
const keptNowhere: Pick<WorkshopInput.Dependencies, 'keep' | 'getKeptStrokeIds'> = {
    keep: (strokeId, { style, packed }) => ({ kind: 'finish', attempt: 1, strokeId, style, packed }),
    getKeptStrokeIds: () => []
};

/** An input whose reservations are taken at once and whose finishes wait for `finished`; it records both. */
function createRecordingInput(events: string[], finished: Promise<void>): WorkshopInput {
    return new WorkshopInput({
        reserve: async (strokeId) => {
            events.push('reserve ' + strokeId);
            return taken;
        },
        ...keptNowhere,
        settle: async (strokeId, kept) => {
            events.push('finish ' + strokeId + ' ' + (kept?.kind === 'finish' ? kept.style : 'nothing'));
            await finished;
            return taken;
        },
        changed: () => {},
        problem: (message) => {
            throw new Error(message);
        }
    });
}

describe('Dropworks workshop input', () => {
    it('reserves nothing for a cancelled queued pointer, and Ready waits for the first finish', async () => {
        const finish = Promise.withResolvers<void>();
        const events: string[] = [];
        const input = createRecordingInput(events, finish.promise);
        const first = input.beginStroke();
        if (first === undefined) {
            throw new Error('Expected the first pointer to be captured.');
        }
        const committed = input.endStroke(ink, first.strokeId);
        await first.granted;
        const queued = input.beginStroke();
        if (queued === undefined) {
            throw new Error('Expected a queued pointer to be captured.');
        }
        const cancellation = input.endStroke(null, queued.strokeId);
        await input.act('ready', async () => {
            events.push('ready');
            return taken;
        });
        expect(events).toEqual(['reserve ' + first.strokeId, 'finish ' + first.strokeId + ' chalk']);
        finish.resolve();
        await Promise.all([committed, cancellation]);
        expect(await queued.granted).toBe(false);
        await input.act('ready', async () => {
            events.push('ready');
            return taken;
        });
        expect(input.pending).toBeNull();
        expect(events).toEqual(['reserve ' + first.strokeId, 'finish ' + first.strokeId + ' chalk', 'ready']);
    });

    it('reports a refused reservation against its stroke and lets the next pointer start', async () => {
        const problems: string[] = [];
        const input = new WorkshopInput({
            reserve: async () => Either.ofLeft('Board full or reservation unavailable'),
            ...keptNowhere,
            settle: async () => taken,
            changed: () => {},
            problem: (message, strokeId) => problems.push(strokeId === undefined ? message : strokeId + ': ' + message)
        });
        const refused = input.beginStroke();
        expect(await refused?.granted).toBe(false);
        expect(problems).toEqual([refused?.strokeId + ': Board full or reservation unavailable']);
        expect(input.pending).toBeNull();
        expect(input.beginStroke()).toBeDefined();
    });

    // B2: the host admits one reservation per principal, so a new stroke reserves only after the resent draft settles.
    it('queues a stroke begun while an unconfirmed draft is resent behind the resend', async () => {
        const resent = Promise.withResolvers<void>();
        const events: string[] = [];
        const input = new WorkshopInput({
            reserve: async () => {
                events.push('reserve');
                return taken;
            },
            ...keptNowhere,
            settle: async () => taken,
            changed: () => {},
            problem: (message) => {
                throw new Error(message);
            }
        });
        const resend = input.act('resend', async () => {
            events.push('resend');
            await resent.promise;
            events.push('resent');
            return taken;
        });
        const stroke = input.beginStroke();
        if (stroke === undefined) {
            throw new Error('Expected a pointer begun during the resend to be captured.');
        }
        await Promise.resolve();
        expect(events).toEqual(['resend']);
        resent.resolve();
        await resend;
        expect(await stroke.granted).toBe(true);
        expect(events).toEqual(['resend', 'resent', 'reserve']);
    });
});
