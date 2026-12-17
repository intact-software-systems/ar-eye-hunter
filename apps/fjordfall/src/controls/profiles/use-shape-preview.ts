import { useState } from 'react';

import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';

export interface ShapeDialogProps extends RuleFocus {
    readonly close: () => void;
}

// Hold the drawing layers paired with the opened model throughout a local preview.
export function useShapePreview({ studio, item, close }: ShapeDialogProps, name: string) {
    const [source] = useState(studio.snapshot().draftSource);
    const [notice, report] = useState('');
    function apply(preview: WorldObject) {
        const view = studio.snapshot();
        if (
            studio.room || view.mode !== 'Create' || view.draft !== item || view.draftSource !== source ||
            view.pending || view.busy || view.revision || view.outline || view.testing
        ) {
            report('Drawing changed. Reopen ' + name + '.');
            return;
        }
        if (preview === item) {
            return;
        }
        if (studio.reshape(preview) || studio.snapshot().revision) {
            close();
        }
        else {
            report(studio.snapshot().notice || 'Could not reshape this drawing.');
        }
    }
    return { source, notice, report, apply };
}
