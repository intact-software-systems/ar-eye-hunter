import type { Participant } from '../participant.ts';
import type { PlayFrame } from '../solo-play.ts';
import { computePlayPoses } from './compute-play-poses.ts';
import type { SimulationState } from './simulation-state.ts';

export function visibleObjects(session: SimulationState, solo: boolean) {
    const pickups = session.pickups;
    if (!solo || !pickups?.size || session.access) {
        return session.objects;
    }
    return session.objects.filter(({ item }) =>
        item.solid || !pickups.has(item.id) || !session.game?.hasEarned('solo', item.id)
    );
}

export function frames(session: SimulationState, players: readonly Participant[], solo: boolean) {
    const objects = visibleObjects(session, solo);
    const space = session.space(undefined, objects);
    const poses = computePlayPoses({
        pulley: session.pulley.pose,
        directions: solo ? session.factory?.directions : undefined,
        objects,
        solo,
        adventure: session.access ? undefined : session.adventure,
        companion: session.companion,
        tick: session.tick,
        completedTicks: session.completedTicks
    });
    const walkers = players.filter((player) =>
        !player.spectating && (!player.driver || player.driver.item.abilities?.rideable)
    ).map(({ id, pedestrian, yaw, floor, altitude, driver }) => ({
        id,
        x: driver?.box.x ?? pedestrian.x,
        z: driver?.box.z ?? pedestrian.z,
        y: driver ? driver.deck : floor + altitude,
        yaw
    }));
    const frames = new Map<string, PlayFrame>();
    for (const player of players) {
        // Pass-through triggers stay visible without pushing the chase camera inside the ride.
        const markers = solo && player.driver?.item.id === 'ride' && session.passThroughMarkers;
        const view = markers && markers.size
            ? { ...space, objects: space.objects.filter(({ item }) => item.solid || !markers.has(item.id)) }
            : space;
        frames.set(player.id, {
            ...player.view({ ...view, inventions: solo && !session.access && !session.game }, session.tick),
            ...(session.game && !player.spectating ? { game: session.game.status(player, session.tick) } : {}),
            ...(solo && !session.access && session.challenge ? { game: session.challenge.status() } : {}),
            tick: session.completedTicks + session.tick,
            poses,
            sounds: session.cues,
            players: walkers.filter((walker) => walker.id !== player.id)
        });
    }
    return frames;
}
