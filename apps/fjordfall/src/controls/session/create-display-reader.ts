import { companionGuide, computeRockClearance } from '../../games/companion-guide.ts';
import { adventureFor } from '../../games/create-adventure.ts';
import { tideGate } from '../../games/tide-gate.ts';
import { travelHeading, type PlayFrame, type SoloFrame } from '../../play/solo-play.ts';
import { cameraDepth } from '../../terrain/swimming-water.ts';
import { groundLevel } from '../../terrain/voxel-world.ts';
import type { Display, Playback } from '../use-play-session.ts';

interface DisplayFrame {
    readonly frame: PlayFrame;
    readonly presented: SoloFrame;
    readonly now: number;
    readonly focus: string | undefined;
}

function computeDisplay(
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

export function createGuideReader({ world, play }: Pick<Playback, 'world' | 'play'>) {
    const hazard = world.game?.objectives.find((goal) => goal.kind === 'Hazard')?.object;
    const adventure = adventureFor(world);
    const clearance = computeRockClearance(world, adventure);
    return function guide (frame: PlayFrame) {
        const target = play?.companionTarget;
        if (!play || !target) {
            return;
        }
        const walking = play.walkingView();
        const origin = walking
            ? { ...walking, y: world.terrain ? groundLevel(world.terrain, walking, world.game?.diving) : 0 }
            : frame.poses.find((pose) => pose.id === frame.occupied);
        if (!origin) {
            return;
        }
        return companionGuide({
            origin,
            yaw: travelHeading(frame.camera),
            poses: frame.poses,
            target,
            clearance,
            hazard
        });
    };
}

function shoreInvitation({ sandbox, shore, session }: Playback) {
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

export function createDisplayReader(playback: Playback) {
    const { session, view, world, sandbox, play } = playback;
    const { input, demo } = session;
    const guide = createGuideReader(playback);
    const shore = shoreInvitation(playback);
    const tide = sandbox && tideGate(world);
    // Proximity lamps can stay on throughout a walk. Reserve the status for player actions.
    const colours = new Map(
        world.objects.filter((item) => item.villagePart !== 'Lamp' || item.behavior?.kind !== 'React').map((
            item
        ) => [item.id, item.light])
    );
    let lightUntil = 0;
    let glow: string | undefined;
    return function readDisplay (snapshot: DisplayFrame) {
        const { frame, now, focus } = snapshot;
        const display = computeDisplay(snapshot, world, colours);
        display.canReplay = !!frame.game?.result && !!play && !play.intermission && !demo;
        display.transformation = sandbox?.transformation;
        display.invitedTo = sandbox?.invitation.invitedTo;
        display.companionGuide = guide(frame);
        display.shore = shore?.(frame);
        if (sandbox && !input.view && !display.shore) {
            display.loose = sandbox.loose.control;
            display.whaleCabin = sandbox.whaleCabin;
            if (display.whaleCabin?.place === 'dock') {
                display.prompt = 'Drive whale';
            }
            else if (display.whaleCabin) {
                display.message ||= 'Whale cabin';
            }
            display.pulley = sandbox.pulley.control;
            const action = tide?.action(sandbox, frame);
            display.tide = display.pulley?.status && action !== 'Keep open' ? undefined : action;
            if (!display.pulley && !display.tide) {
                display.factory = sandbox.factory?.nearby(sandbox.walkingView());
            }
        }
        if (display.lit) {
            lightUntil = now + 550;
            glow = display.glow;
        }
        else if (now < lightUntil) {
            display.lit = true;
            display.glow = glow;
        }
        display.focus = focus;
        display.nearResident = session.scene.nearResident;
        if (playback.filming && !playback.motion?.matches) {
            const { shot, available } = playback.filming.tripCamera;
            display.trip = { shot, available };
        }
        if (!demo) {
            display.effect = play?.effectControl(input.view);
        }
        display.controller = input.controller.connected;
        display.waitingForWater = play?.waitingForWater;
        display.trialSuccess = play?.trialSuccess;
        display.directions = updateDirections(frame, playback);
        if (play && !view.testing && !demo && !input.view && view.portals.length) {
            display.portal = play.nearbyPortal(view.portals);
        }
        display.feeding = play?.feeding;
        display.jumping = input.view && input.view !== 'Fly' ? play?.jumping(input.view.id) : undefined;
        return display;
    };
}

function updateDirections(frame: PlayFrame, { session, sandbox, play }: Playback) {
    const { input } = session;
    if (sandbox) {
        return input.navigation.update(frame, sandbox.walkingPosition(), input.view);
    }
    if (!play && input.navigation.target) {
        return input.navigation.update(frame, undefined, undefined);
    }
}
