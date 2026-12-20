import {
    idleInput,
    type PlayFrame,
    type PlayInput
} from '../../../play/solo-play.ts';
import { verticalFovDegrees } from '../../../play/visibility.ts';
import type { FjordWorld } from '../../../world/fjord-world.ts';

export interface ReunionView {
    sample(input: PlayInput, manual: boolean): PlayInput;
    present(frame: PlayFrame, aspect: number):
        | { readonly changed: boolean; readonly frame: PlayFrame; readonly dismiss: () => void; }
        | { readonly changed: boolean; readonly frame?: never; readonly dismiss?: never; }
        | undefined;
}

// Each viewer can return independently. Holding forward to finish the
// rescue shouldn't immediately dismiss the view on the helper's phone.
export function createReunionView(world: FjordWorld): ReunionView | undefined {
    if (world.game?.outcome !== 'The Floating Village') {
        return;
    }
    const [villager, , village] = world.game.objectives;
    let previous = idleInput;
    let dismissed = false;
    let showing = false;
    function dismiss() {
        dismissed = true;
    }
    function sample(input: PlayInput, manual: boolean) {
        const held = previous;
        previous = input;
        if (!showing || dismissed) {
            return input;
        }
        if (manual || input.camera || input.interact || input.honk || input.lights || newDirection(input, held)) {
            dismiss();
            return input;
        }
        // Keep the simulation and room clock running while the player watches.
        return { ...idleInput, aspect: input.aspect };
    }
    function present(frame: PlayFrame, aspect: number) {
        if (!frame.game?.result) {
            dismissed = false;
            showing = false;
            return;
        }
        const changed = showing;
        if (dismissed) {
            showing = false;
            return { changed };
        }
        const actor = frame.poses.find((p) => p.id === villager.object);
        const home = frame.poses.find((p) => p.id === village.object);
        if (!actor || !home) {
            return;
        }
        const x = (actor.x + home.x) / 2, z = (actor.z + home.z) / 2;
        const distance = Math.max(3, 1.95 / (Math.max(.25, aspect) * Math.tan(verticalFovDegrees * Math.PI / 360)));
        const camera = { x, y: home.y + 1 + distance * .24, z: z + distance, yaw: 0, pitch: -Math.atan(.24) };
        showing = true;
        return { frame: { ...frame, camera }, dismiss, changed: !changed };
    }
    return { sample, present };
}

function newDirection(input: PlayInput, held: PlayInput) {
    for (const axis of ['move', 'strafe', 'turn', 'lift', 'lookX', 'lookY'] as const) {
        const value = input[axis];
        if (value && Math.sign(value) !== Math.sign(held[axis] ?? 0)) {
            return true;
        }
    }
    return false;
}
