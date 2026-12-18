import { versionHeads } from '../../library/library-version.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { portalLabel } from '../../world/studio-view.ts';
import type { Studio } from '../../world/studio.ts';
import { workshopKit } from './workshop-kit.ts';

export interface DrawingChoice {
    readonly label: string;
    readonly item: WorldObject;
}

export async function availableDrawings(studio: Studio) {
    const { world, worlds } = studio.snapshot();
    const choices: DrawingChoice[] = [];
    function resultWithKit(notice = '') {
        return { choices: [...choices, ...workshopKit(world)], notice };
    }
    for (const slot of [world, ...worlds.filter((entry) => entry.id !== world.id)]) {
        for (const item of slot.objects) {
            choices.push({ label: item.name + ' · ' + portalLabel(slot, worlds), item });
        }
    }
    try {
        const result = await studio.files.readVersions();
        if (!result.right) {
            return resultWithKit(result.left);
        }
        for (const entry of versionHeads(result.right)) {
            if (entry.kind === 'World' || entry.kind === 'Game') {
                continue;
            }
            for (const item of entry.world.objects) {
                choices.push({ label: item.name + ' · ' + entry.folder, item });
            }
        }
        const { drafts, incomplete } = await studio.files.readWorkingDrafts(result.right);
        for (const draft of drafts) {
            if (draft.world.id === world.id) {
                continue;
            }
            const item = draft.world.objects[0];
            choices.push({ label: item.name + ' · Draft in ' + draft.origin, item });
        }
        return resultWithKit(incomplete ? 'Some drafts could not be opened.' : '');
    }
    catch {
        return resultWithKit('Some saved drawings could not be opened.');
    }
}
