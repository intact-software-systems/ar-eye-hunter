import { controlsMotion } from '../../abilities/ability.ts';
import { SELF } from '../../rules/object-rule.ts';
import { RuleTimeline } from '../../rules/rule-timeline.ts';
import { applyAction } from '../actions/apply-action.ts';
import type { Participant } from '../participant.ts';
import { resolveSpawn } from '../physics/walking-position.ts';
import {
    idleInput,
    type PlayInput,
    type TickInput
} from '../solo-play.ts';
import { frameArrival } from '../travel/participant-camera.ts';
import { createPlayObjects } from './create-play-objects.ts';
import type { SimulationState } from './simulation-state.ts';
import { syncParticipants } from './sync-participants.ts';

interface SessionRoster {
    readonly everyone: Participant[];
    readonly players: Participant[];
}

export function roster(session: SimulationState, inputs: ReadonlyMap<string, PlayInput | TickInput>): SessionRoster {
    const previousAspect = session.previewMode === 'workshop' ? session.players.get('solo')?.aspect : undefined;
    const everyone = syncParticipants({
        members: session.players,
        inputs,
        access: session.access,
        spawn: (id) => spawnParticipant(session, id),
        enterPreview: (player) => enterPreview(session, player)
    });
    const players = everyone.filter((player) => !player.spectating);
    // Input supplies the aspect after entry. A narrower viewport can crop a previously fitting subject.
    const player = players[0];
    if (
        session.previewMode === 'workshop' && player?.framing?.kind === 'Arrival' &&
        (previousAspect === undefined || player.aspect < previousAspect)
    ) {
        frameArrival(player, session.space(player), player.framing.subject);
    }
    session.game?.syncPlayers(players);
    return { everyone, players };
}

export function resetRound(session: SimulationState, inputs: ReadonlyMap<string, PlayInput | TickInput>) {
    session.completedTicks += session.tick;
    session.tick = 0;
    session.players.clear();
    session.cues = [];
    session.timeline = new RuleTimeline();
    session.objects = createPlayObjects(session.world);
    session.byId = new Map(session.objects.map((object) => [object.item.id, object]));
    const idle = new Map<string, PlayInput>();
    for (const [id, input] of inputs) {
        idle.set(id, { ...idleInput, aspect: input.aspect });
    }
    return roster(session, idle);
}

function spawnParticipant(session: SimulationState, id: string) {
    if (id === 'solo' && !session.access && !session.game && !session.previewId && !session.players.size) {
        return session.soloStart();
    }

    // Start on opposite sides of the supply lane even if one room member arrives later.
    const lane = session.access && session.game?.pairedBuild
        ? id === session.access.director ? 'left' : 'right'
        : 'center';
    return resolveSpawn(session.space(), session.spawn, lane);
}

function enterPreview(session: SimulationState, player: Participant) {
    const preview = session.previewId && session.byId.get(session.previewId);
    if (!preview || session.machineTrial) {
        return;
    }
    const settings = preview.item.abilities;
    if (session.previewMode === 'workshop' && settings) {
        if (settings.enabled.includes('Light up')) {
            applyAction(session, { player, source: preview, action: { kind: 'Light up', target: SELF } });
        }
        if (settings.enabled.includes('Play sound')) {
            applyAction(session, {
                player,
                source: preview,
                action: { kind: 'Play sound', target: SELF, sound: settings.sound }
            });
        }
    }
    if (session.previewMode === 'camera' || settings?.enabled.some(controlsMotion)) {
        player.enter(preview, session.space(player), session.tick);
        if (session.previewMode === 'camera') {
            player.thirdPerson = false;
            player.mounted = true;
        }
    }
    else if (preview.item.parts?.length && !session.bridgeTrial) {
        // Keep the player in reach of the hinge while the camera frames the assembly.
        player.framing = { kind: 'Assembly', subject: preview };
        player.thirdPerson = true;
    }
    if (session.previewMode === 'workshop' && player.onFoot && !player.framing) {
        player.framing = { kind: 'Arrival', subject: preview };
    }
}
