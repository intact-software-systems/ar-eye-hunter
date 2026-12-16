import { companionGuide, splitRockClearance } from '../../games/companion-guide.ts';
import { adventureFor } from '../../games/create-adventure.ts';
import type { PlayFrame, SoloFrame } from '../../play/solo-play.ts';
import { cameraDepth } from '../../terrain/swimming-water.ts';
import type { Display, Playback } from '../use-play-session.ts';

interface DisplayFrame {
    readonly frame: PlayFrame;
    readonly presented: SoloFrame;
    readonly now: number;
    readonly focus: string | undefined;
}

function computeDisplay(
    frame: PlayFrame,
    presented: SoloFrame,
    colours: ReadonlyMap<string, string>
): Display {
    let lit = false;
    let glow: string | undefined;
    for (const pose of frame.poses) {
        if (pose.lit) {
            lit = true;
            if (pose.id === frame.occupied) {
                glow = colours.get(pose.id);
            }
        }
    }
    const depth = presented.depth;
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
        speed: Math.round(Math.abs(frame.speed) * 3.6),
        occupied: frame.occupied,
        driving: !!frame.occupied,
        lit,
        glow
    };
}

function createGuideReader({ world, play }: Playback) {
    const hazard = world.game?.objectives.find((goal) => goal.kind === 'Hazard')?.object;
    const splitRock = adventureFor(world) === 'The Lost Lighthouse' ? splitRockClearance(world) : undefined;
    return function guide (frame: PlayFrame) {
        const target = play?.companionTarget;
        if (play && target) {
            const walking = play.walkingView();
            const origin = walking ? { ...walking, y: 0 } : frame.poses.find((pose) => pose.id === frame.occupied);
            if (origin) {
                return companionGuide({
                    origin,
                    yaw: frame.camera.yaw,
                    poses: frame.poses,
                    target,
                    splitRock,
                    hazard
                });
            }
        }
    };
}

export function createDisplayReader(playback: Playback) {
    const { session, view, world, sandbox, play } = playback;
    const { input, demo } = session;
    const guide = createGuideReader(playback);
    const colours = new Map(world.objects.map((item) => [item.id, item.light]));
    let lightUntil = 0;
    let glow: string | undefined;
    return function readDisplay ({ frame, presented, now, focus }: DisplayFrame) {
        const display = computeDisplay(frame, presented, colours);
        display.transformation = sandbox?.transformation;
        display.invitedTo = sandbox?.invitation.invitedTo;
        display.companionGuide = guide(frame);
        if (world.game?.diving && world.terrain) {
            const depth = cameraDepth(world.terrain, frame.camera);
            if (depth > 0) {
                display.underwater = true;
                display.flightHeight = 'Underwater · ' + depth.toFixed(1) + ' m deep';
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
        if (sandbox) {
            display.directions = input.navigation.update(frame, sandbox.walkingView(), input.view);
        }
        else if (!play && input.navigation.target) {
            display.directions = input.navigation.update(frame, undefined, undefined);
        }
        display.trialSuccess = play?.trialSuccess;
        if (play && !view.testing && !demo && !input.view && view.portals.length) {
            display.portal = play.nearbyPortal(view.portals);
        }
        display.feeding = play?.feeding;
        display.jumping = input.view && input.view !== 'Fly' ? play?.jumping(input.view.id) : undefined;
        return display;
    };
}
