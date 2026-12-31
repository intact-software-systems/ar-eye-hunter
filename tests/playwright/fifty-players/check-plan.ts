import { computeMachineRooms, computePlayerRooms } from './compute-player-rooms.ts';
import { parsePlayArguments } from './play-arguments.ts';

/** Refuses what a machine would refuse, before any machine starts. It needs no installed package. */
const command = parsePlayArguments(process.argv.slice(2));
if (command.kind === 'play') {
    computeMachineRooms(computePlayerRooms(command.plan.players), command);
}
