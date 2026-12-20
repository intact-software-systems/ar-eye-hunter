import { evaluateRules } from '../actions/evaluate-rules.ts';
import { moveObjects } from '../move-objects.ts';
import { Participant, step } from '../participant.ts';
import { moveTransports } from '../physics/move-transports.ts';
import { type PlayFrame, type PlayInput, type TickInput } from '../solo-play.ts';
import type { Steering } from '../swimming/swimmer-view.ts';
import { frameArrival } from '../travel/participant-camera.ts';
import { watchRelease } from './creation-release.ts';
import { frames } from './frames.ts';
import { moveCompanion } from './move-companion.ts';
import { resetRound, roster } from './roster.ts';
import type { SimulationState } from './simulation-state.ts';

export function simulate(session: SimulationState, { elapsedSeconds, inputs, solo }: {
    elapsedSeconds: number;
    inputs: ReadonlyMap<string, PlayInput | TickInput>;
    solo?: { readonly steering: Steering | undefined; };
}): ReadonlyMap<string, PlayFrame> {
    session.cues = [];
    const soloSandbox = !!solo && !session.access && !session.game;
    const soloFreePlay = soloSandbox && !session.previewId && !session.previewMode && !session.challenge;
    const arriving = soloFreePlay && !session.players.size;
    let { everyone, players } = roster(session, inputs);
    if (arriving && players.length && !session.machineTrial) {
        const player = players[0];
        frameArrival(player, session.space(player));
    }
    if (!session.tick) {
        watchRelease(session);
    }
    session.elapsedMs += elapsedSeconds * 1000;
    const frameSeconds = session.clock.advance(session.elapsedMs);
    session.pendingLookSeconds += frameSeconds;
    while (session.clock.consumeStep()) {
        // Keep only the portion of this frame's pointer movement after the tick boundary.
        session.pendingLookSeconds = Math.max(0, session.pendingLookSeconds - step);
        const tail = frameSeconds > 0 ? session.pendingLookSeconds / frameSeconds : 0;
        session.tick++;
        if (session.game?.intermission) {
            for (const input of inputs.values()) {
                if ('sample' in input) {
                    input.sample();
                }
            }
            if (session.game.restart(session.tick)) {
                ({ everyone, players } = resetRound(session, inputs));
            }
            continue;
        }
        for (const player of everyone) {
            if (player.spectating) {
                player.explore(inputs.get(player.id)!);
            }
        }
        for (const player of players) {
            session.branch?.advance(player.driver, session.tick);
            player.move({
                soloFreePlay,
                source: inputs.get(player.id)!,
                tail,
                space: { ...session.space(player), inventions: soloSandbox, rainbowBridge: session.crossing.bridge },
                tick: session.tick
            });
        }
        for (const player of players) {
            if (session.loose.active) {
                player.clearEdges();
            }
            player.interactWith({ ...session.space(), inventions: soloSandbox }, session.tick);
        }
        advanceObjectsAndRules(session, players, { steering: solo?.steering, inventions: soloSandbox });
        for (const player of players) {
            session.trial?.motion(player, session.terrain, session.tick);
            player.clearEdges();
        }
        watchRelease(session);
    }
    return frames(session, everyone, !!solo);
}

function advanceObjectsAndRules(
    session: SimulationState,
    players: Participant[],
    { steering, inventions }: { steering?: Steering; inventions: boolean; }
) {
    const space = session.space();
    const call = session.effects.advance(session.tick, session.byId);
    moveObjects(
        players,
        {
            ...space,
            inventions,
            steering,
            call,
            feeding: session.meal?.diner(session.tick),
            companion: session.companion?.body
        },
        session.tick
    );
    const leader = session.players.get('solo');
    if (leader && session.companion) {
        moveCompanion(session, leader, { steering, arrival: false });
        // A scout travels outside the quest roster so it cannot trigger objectives.
        if (session.adventure) {
            const scout = session.companion.body;
            scout.turn?.advance(scout.box.yaw, step);
        }
    }
    session.game?.advance({ tick: session.tick, players, objects: session.byId, space });
    session.timeline.beginTick(session.tick, players, inventions ? space : undefined);
    for (const source of session.objects) {
        evaluateRules(session, source, players);
        if (leader) {
            source.turn?.advance(source.box.yaw, step);
        }
    }
    if (inventions) {
        session.loose.advance();
        session.pulley.advance();
        session.factory?.advance(session.space());
        const message = moveTransports(session.space(), session.tick);
        session.challenge?.advance(session.tick);
        const discovery = leader && session.village?.advance(leader, session.tick, steering?.id);
        if (discovery) {
            leader?.hint(discovery, session.tick);
        }
        if (message) {
            leader?.hint(message, session.tick);
        }
    }
}
