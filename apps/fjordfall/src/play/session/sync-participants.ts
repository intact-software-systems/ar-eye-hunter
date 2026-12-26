import type { HostPermissions } from '../../multiplayer/host-permissions.ts';
import { Participant } from '../participant.ts';
import type { WalkingPosition } from '../physics/walking-position.ts';
import type { PlayInput, TickInput } from '../solo-play.ts';

interface Roster {
    readonly members: Map<string, Participant>;
    readonly inputs: ReadonlyMap<string, PlayInput | TickInput>;
    readonly access: HostPermissions | undefined;
    readonly spawn: (id: string) => WalkingPosition;
    readonly enterPreview: (player: Participant) => void;
}

export function syncParticipants({ members, inputs, access, spawn, enterPreview }: Roster) {
    const ids = [...inputs.keys()].sort();
    for (const [id, player] of members) {
        const spectating = access?.members.get(id)?.role === 'Spectator';
        const leaving = !inputs.has(id) || player.spectating !== spectating;
        if (player.held && (leaving || access && !access.canCarry(id, player.held.item.id))) {
            player.cancelCarry();
        }
        if (leaving) {
            members.delete(id);
        }
        else if (player.driver && access && !access.canDrive(id, player.driver.item.id)) {
            player.leaveSeat(spawn(id));
            player.clearEdges();
        }
    }
    const players: Participant[] = [];
    for (const id of ids) {
        let player = members.get(id);
        if (!player) {
            player = new Participant(id, spawn(id));
            members.set(id, player);
            enterPreview(player);
        }
        const member = access?.members.get(id);
        player.spectating = member?.role === 'Spectator';
        const team = member?.team ?? '';
        if (team || player.assignedTeam !== team) {
            player.team = team;
            player.assignedTeam = team;
        }
        players.push(player);
        const source = inputs.get(id)!;
        if ('sample' in source) {
            player.aspect = source.aspect;
        }
        else {
            player.collect(source);
        }
    }

    return players;
}
