import { useState } from 'react';

import type { DrawingChoice } from '../../library/available-drawings.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import { focusTool } from '../selection-draft.ts';
import type { Assembly } from './invention.ts';
import { useAssemblyPreview } from './use-assembly-preview.ts';
import type { KitChoice } from './workshop-kit.ts';

export interface AssemblyProps {
    readonly base: WorldObject;
    readonly choice: DrawingChoice | KitChoice;
    readonly studio: Studio;
    readonly close: () => void;
}

export type Fit = Required<Pick<Assembly, 'side' | 'divisor' | 'offset' | 'pivot' | 'orientation'>>;

export const upright: Fit['orientation'] = [1, 2, 3];

function startFit(choice: DrawingChoice | KitChoice): Fit {
    return {
        side: 'kind' in choice ? choice.side : 'Top',
        divisor: 'kind' in choice ? choice.divisor : 2,
        offset: [0, 0],
        orientation: upright,
        pivot: 'kind' in choice && (choice.kind === 'Wing' || choice.kind === 'Door') ? 'Hinge' : 'Fixed'
    };
}

export function useAssembly({ studio, base, choice, close }: AssemblyProps) {
    const [id] = useState(() => studio.nextId());
    const [partner] = useState(() => studio.nextId());
    const [paired, pair] = useState(false);
    const [fit, change] = useState(() => startFit(choice));
    const [test, pose] = useState(false);
    const [error, report] = useState('');
    const room = studio.room;
    const preview = useAssemblyPreview({ studio, base, choice, fit, id, partner, paired });
    function adjust(next: Partial<typeof fit>) {
        if (next.side && next.side !== 'Left' && next.side !== 'Right') {
            pair(false);
        }
        pose(false);
        report('');
        change({ ...fit, offset: [0, 0], ...next });
    }
    function keep() {
        const { model } = preview;
        const view = studio.snapshot();
        if (
            room !== studio.room || (room && (room.offline || !view.editing || !room.leases.token(view.editing.id))) ||
            view.mode !== 'Create' || view.draft !== base || view.pending || view.revision ||
            view.busy || view.outline || view.testing || view.partTool?.gesture || typeof model === 'string'
        ) {
            report('Drawing changed. Reopen Combine.');
            return;
        }
        if (studio.reshape(model)) {
            studio.partTool(focusTool(base.id, model.parts?.at(-1)));
            close();
        }
        else if (studio.snapshot().revision) {
            close();
        }
        else {
            report(studio.snapshot().notice || 'Could not attach this part.');
        }
    }
    return { ...preview, paired, pair, error, keep, fit, adjust, test, pose };
}
