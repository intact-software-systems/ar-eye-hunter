import { computePrompt } from '../nearest-interaction.ts';
import type { Participant } from '../participant.ts';
import { craneAction } from '../physics/crane-action.ts';
import type { PlaySpace } from '../physics/play-space.ts';
import { resolveLift, unloadCargo } from '../physics/unload-cargo.ts';
import { resolveExit } from '../physics/walking-position.ts';

export function vehicleInteraction(player: Participant, space: PlaySpace, tick: number) {
    if (!player.driver) {
        return;
    }
    const crane = craneAction(player.driver, space);
    if (crane?.perform) {
        player.vehicle.speed = 0;
        player.hint(crane.perform(), tick);
        return;
    }
    if (player.driver.load) {
        const cargo = player.driver.load;
        if (player.driver.altitude < .1) {
            unloadCargo(cargo, player.driver, space);
        }
        player.hint(cargo.carrier ? 'Land in a clear spot to unload.' : 'Unloaded ' + cargo.item.name, tick);
        return;
    }
    const cargo = crane ? undefined : resolveLift(player.driver, space);
    if (cargo) {
        player.driver.load = cargo;
        cargo.carrier = player.driver;
        cargo.placementHeight = 0;
        player.vehicle.speed = 0;
        player.hint('Carrying ' + cargo.item.name, tick);
        return;
    }
    exitVehicle(player, space, tick);
}

export function exitVehicle(player: Participant, space: PlaySpace, tick: number) {
    if (!player.driver) {
        return;
    }
    if (player.driver.load) {
        player.hint(
            player.driver.hoist ? 'Deliver the cargo before getting out.' : 'Unload the cargo before getting out.',
            tick
        );
        return;
    }
    if (player.driver.altitude > 0.3) {
        player.hint('Land before getting out.', tick);
        return;
    }
    const exit = resolveExit(player.driver, space);
    if (!exit) {
        player.hint(
            player.driver.item.abilities?.rideable
                ? 'Wait for a clear spot to step off.'
                : 'No space to exit. Drive to a clear spot.',
            tick
        );
        return;
    }
    player.leaveSeat(exit);
}

export function prompt(player: Participant, space: PlaySpace) {
    if (player.spectating) {
        return '';
    }
    if (player.held) {
        return 'Drop ' + player.held.item.name;
    }
    if (!player.driver) {
        return computePrompt(player.promptTarget);
    }
    const crane = craneAction(player.driver, space);
    if (crane?.prompt) {
        return crane.prompt;
    }
    if (player.driver.load) {
        return 'Unload ' + player.driver.load.item.name;
    }
    const cargo = crane ? undefined : resolveLift(player.driver, space);
    if (cargo) {
        return 'Lift ' + cargo.item.name;
    }
    return (player.driver.item.abilities?.rideable ? 'Step off ' : 'Exit ') + player.driver.item.name;
}
