import type { PlayFrame, SoloFrame } from '../../../play/solo-play.ts';
import { cabinPineAt } from '../../../terrain/archipelago-shore.ts';
import { cameraDepth } from '../../../terrain/swimming-water.ts';
import type { Display, Playback } from '../../use-play-session.ts';

export interface DisplayFrame {
    readonly frame: PlayFrame;
    readonly presented: SoloFrame;
    readonly now: number;
    readonly focus: string | undefined;
}

export function computeDisplay(
    { frame, presented }: DisplayFrame,
    world: Playback['world'],
    colours: ReadonlyMap<string, string>
): Display {
    let lit = false;
    let glow: string | undefined;
    for (const pose of frame.poses) {
        if (pose.lit && colours.has(pose.id)) {
            lit = true;
            if (pose.id === frame.occupied) {
                glow = colours.get(pose.id);
            }
        }
    }
    const dive = world.game?.diving && world.terrain ? cameraDepth(world.terrain, frame.camera) : 0;
    const depth = dive > 0 ? dive : presented.depth;
    return {
        underwater: depth !== undefined && depth > 0,
        flightHeight: depth === undefined
            ? undefined
            : depth > 0
            ? 'Underwater · ' + depth.toFixed(1) + ' m deep'
            : Math.round(presented.camera.y) + ' m',
        game: frame.game,
        prompt: frame.prompt,
        message: frame.message,
        machineTrace: presented.machineTrace,
        speed: Math.round(Math.abs(frame.speed) * 3.6),
        occupied: frame.occupied,
        driving: !!frame.occupied,
        lit,
        glow
    };
}

export function shoreInvitation({ sandbox, shore, session }: Playback) {
    if (!sandbox || !shore) {
        return;
    }
    let dismissed = false;
    let range: number | undefined;
    const invitation = {
        id: shore,
        dismiss: () => {
            dismissed = true;
        }
    };
    return (frame: PlayFrame) => {
        if (dismissed) {
            return;
        }
        const walker = sandbox.walkingView();
        const copy = frame.poses.find((pose) => pose.id === shore);
        if (!walker || !copy || session.input.view) {
            invitation.dismiss();
            return;
        }
        const distance = Math.hypot(walker.x - copy.x, walker.z - copy.z);
        // The arrival camera starts farther back for wide drawings and portrait screens.
        range ??= distance + 2;
        if (distance <= range) {
            return invitation;
        }
        invitation.dismiss();
    };
}

export function updateNavigation(display: Display, frame: PlayFrame, { session, sandbox, play, world }: Playback) {
    const { input } = session;
    const walker = sandbox?.walkingPosition();
    if (sandbox || (!play && input.navigation.target)) {
        display.directions = input.navigation.update(frame, walker, sandbox ? input.view : undefined);
    }
    if (walker && !input.view && !world.game && !display.directions && !display.prompt && !display.shore) {
        display.message ||= cabinPineAt(world.terrain, walker) ?? '';
    }
}
