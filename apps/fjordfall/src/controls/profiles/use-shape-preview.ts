import { useState } from 'react';

import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { createPlacementDraft } from '../../world/release-creation.ts';

export interface ShapeDialogProps extends RuleFocus {
    readonly close: () => void;
}

// Hold the drawing layers paired with the opened model throughout a local preview.
export function useShapePreview({ studio, item, close }: ShapeDialogProps, name: string) {
    const [source] = useState(studio.snapshot().draftSource);
    const [notice, report] = useState('');
    const [saving, setSaving] = useState(false);
    function current() {
        const view = studio.snapshot();
        return !studio.room && view.mode === 'Create' && view.draft === item && view.draftSource === source &&
            !view.pending && !view.busy && !view.revision && !view.outline && !view.testing;
    }
    function apply(preview: WorldObject) {
        if (!current()) {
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
    async function keepBoth(preview: WorldObject, variant: string) {
        if (!source || preview === item || saving) {
            return;
        }
        setSaving(true);
        report('Saving both in My library…');
        try {
            // Each copy can be reopened independently. Retrying reuses an already saved original.
            for (const model of [item, preview]) {
                if (!current()) {
                    report('Drawing changed. Reopen ' + name + '.');
                    return;
                }
                const draft = createPlacementDraft(model, source, studio.nextId());
                const suffix = ' · ' + variant;
                const label = model === item
                    ? model.name
                    : Array.from(model.name).slice(0, 48 - suffix.length).join('') + suffix;
                const result = await studio.files.writeVersion(
                    { ...draft, world: { ...draft.world, name: label } },
                    { current, sourceVersion: item.libraryVersion }
                );
                if (!result.right) {
                    report((model === item ? '' : 'Original saved. ') + result.left);
                    return;
                }
            }
            apply(preview);
        }
        finally {
            setSaving(false);
        }
    }
    return { source, notice, report, apply, saving, keepBoth: source ? keepBoth : undefined };
}
