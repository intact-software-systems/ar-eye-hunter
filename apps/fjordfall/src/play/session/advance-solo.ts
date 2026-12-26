import type { GroundPoint } from '../../world/fjord-world.ts';
import { isSwimming } from '../explorer-activity.ts';
import type { Participant } from '../participant.ts';
import type { PlayObject } from '../play-object.ts';
import {
    idleInput,
    type Camera,
    type PlayInput,
    type SoloFrame
} from '../solo-play.ts';
import {
    swimmerControls,
    swimmerFrame,
    type SwimmerView
} from '../swimming/swimmer-view.ts';
import { fly } from '../travel/fly.ts';
import { simulate } from './simulate.ts';
import type { SimulationState } from './simulation-state.ts';

export function advanceSolo(
    session: SimulationState,
    { elapsedSeconds, input, view }: { elapsedSeconds: number; input: PlayInput; view?: SwimmerView | 'Fly'; }
): SoloFrame {
    if (session.machineTrial && !session.access) {
        const frames = simulate(session, {
            elapsedSeconds,
            inputs: new Map([['solo', idleInput]]),
            solo: { steering: undefined }
        });
        return {
            ...frames.get('solo')!,
            prompt: '',
            message: '',
            machineTrace: session.machineTrial.describe(),
            camera: session.machineTrial.computeCamera(input.aspect)
        };
    }
    const freeView = !!(view || input.move || input.strafe || input.turn || input.lift || input.lookX ||
        input.lookY || input.camera);
    if (freeView || input.interact || input.honk || input.lights) {
        session.releasedSwimmer = undefined;
        session.shoreSubject = undefined;
    }
    const flying = view === 'Fly' && !session.game && !session.previewId && !session.players.get('solo')?.driver;
    const watching = view === 'Fly' ? undefined : swimmerControls(view, session.byId, input);
    const steering = watching?.steering;
    if (steering) {
        session.meal = undefined;
    }
    if (!flying) {
        session.flight = undefined;
    }
    const frames = simulate(session, {
        elapsedSeconds,
        inputs: new Map([['solo', watching || flying ? idleInput : input]]),
        solo: { steering }
    });
    const frame = frames.get('solo')!;
    const shore = session.shoreSubject;
    let display: SoloFrame = swimmerFrame(frame, shore ? { mode: 'Shore', body: shore } : watching, input.aspect);
    if (flying) {
        const next = fly({
            camera: session.flight ?? frame.camera,
            input,
            seconds: elapsedSeconds,
            terrain: session.terrain
        });
        session.flight = next.camera;
        display = { ...frame, ...next, prompt: '' };
    }

    const pulley = session.pulley.camera(input.aspect, freeView);
    const factory = session.factory?.camera(input.aspect, freeView || !!pulley || input.interact);
    const camera = pulley ?? factory;
    if (camera) {
        display = { ...display, camera, prompt: '', message: factory ? '' : display.message };
    }
    return presentSolo(session, display, { input, view });
}

function presentSolo(
    session: SimulationState,
    display: SoloFrame,
    { input, view }: { input: PlayInput; view?: SwimmerView | 'Fly'; }
) {
    const player = session.players.get('solo');
    if (!view && session.lighthousePier && player?.thirdPerson && player.driver?.item.id === 'ride') {
        display = { ...display, camera: computeLighthouseCamera(player, player.driver, session.lighthousePier) };
    }
    if (!view && player?.thirdPerson && !player.driver && !player.spectating) {
        const { x, z } = player.pedestrian;
        if (Math.hypot(x - display.camera.x, z - display.camera.z) > .75) {
            // Surface swimmers trail their boots below and behind the walking position.
            const { camera } = display;
            const surface = !session.game?.diving && isSwimming(session, player);
            display = {
                ...display,
                camera: surface ? { ...camera, pitch: Math.max(-Math.PI / 2, camera.pitch - .18) } : camera,
                players: [{ id: player.id, x, z, y: player.floor + player.altitude, yaw: player.yaw }]
            };
        }
    }
    if (session.loose.active) {
        display = { ...display, prompt: '' };
    }
    const rolling = session.loose.rolling;
    if (rolling) {
        display = { ...display, rolling };
    }
    if (!view && player?.held) {
        const { width, height, depth } = player.held.bounds;
        const hand = player.thirdPerson
            ? undefined
            : { id: player.held.item.id, diameter: Math.hypot(width, height, depth), height };
        const landing = session.loose.landing;
        const camera = landing && hand
            ? { ...display.camera, pitch: Math.min(display.camera.pitch, -.44) }
            : display.camera;
        display = { ...display, hand, landing, camera };
    }
    if (session.shellBank) {
        display = { ...display, shellBank: true, branchLift: session.branch?.lift };
        if (
            !view && !display.message && player && !player.driver && !player.spectating &&
            session.branch?.near(player.pedestrian)
        ) {
            display = { ...display, message: 'Fallen branch · Go around, drive to lift or fly over.' };
        }
    }
    display = session.invitation.show(display, session.byId);
    display = session.meal?.show(display) ?? display;
    return session.crossing.bridge
        ? { ...display, rainbowBridge: session.crossing.bridge }
        : session.effects.show(display, input);
}
function computeLighthouseCamera(player: Participant, ride: PlayObject, pier: GroundPoint): Camera {
    const { x, z } = ride.box;
    const { yaw, pitch } = player;
    // Rise and pull back continuously along the crossing, clearing the gate and leaving room for the tower.
    const distance = Math.max(11, 23 - .45 * Math.hypot(x - pier.x, z - pier.z));
    return {
        x: x + Math.sin(yaw) * distance,
        z: z + Math.cos(yaw) * distance,
        y: ride.elevation + distance * .337,
        yaw,
        pitch: pitch - .145
    };
}
