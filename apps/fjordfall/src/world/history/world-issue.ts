import { jsonEquals } from '@shared/repository/state-utils.ts';
import { placeObject, type FjordWorld } from '../fjord-world.ts';
import { hasSoloDesign, soloDesignNotice } from '../solo-design.ts';
import { type StudioView } from '../studio-view.ts';
import { inspectWorld, validateWorld } from '../world-file.ts';
import type { WorkspaceTabs } from './workspace-tabs.ts';

export function worldIssue(tabs: WorkspaceTabs, view: StudioView, world: FjordWorld) {
    if (tabs.shared && hasSoloDesign(world)) {
        return soloDesignNotice;
    }
    const [issue] = validateWorld(world);
    if (issue || !view.draft) {
        return issue;
    }
    const { draft, pending, editing } = view;
    if (tabs.parked && !inspectWorld(placeObject(world, tabs.parked.draft, 'new')).world) {
        return 'This change would break a link in your other draft.';
    }
    if (pending && (editing || pending.id === draft.id) && world.objects.includes(pending)) {
        return;
    }
    if (editing) {
        const current = world.objects.find((item) => item.id === editing.id);
        if (!jsonEquals(current, editing) || !inspectWorld(placeObject(world, draft, 'move')).world) {
            return 'Finish editing this creation in Create first.';
        }
        return;
    }
    if (tabs.submittedDraft?.id === draft.id) {
        return;
    }
    const preview = inspectWorld(placeObject(world, draft, 'new'));
    if (!preview.world) {
        return 'This change would break your draft. Open Create and update it first. ' + preview.issues[0];
    }
}
