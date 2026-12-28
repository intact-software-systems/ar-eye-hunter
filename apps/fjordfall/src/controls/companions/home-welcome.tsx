import { useEffect, useState } from 'react';

import { disposeTree } from '../../scene/dispose-tree.ts';
import { ExplorerModel } from '../../scene/explorer/explorer-model.ts';
import type {
    CompanionBond,
    CompanionHouse,
    CompanionTrick,
    TrickMove
} from '../../world/companion-choice.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { Explorer } from '../explorer/explorer.ts';
import { useExplorer } from '../settings/device-settings.tsx';
import { seatDrawing, type TrickStageView } from '../stage-renderer.ts';
import { computeTrickPose, useStage } from '../tricks/trick-stage.tsx';

interface Welcome {
    readonly house: CompanionHouse;
    readonly trick?: CompanionTrick;
}

export function homeWelcome({ house, tricks, trickPreference }: CompanionBond): Welcome | undefined {
    if (house?.left !== 'Shell' && house?.right !== 'Shell') {
        return;
    }
    const favourite = tricks?.find((trick) => trick.name === trickPreference?.favourite);
    return { house, trick: favourite ?? tricks?.at(-1) };
}

function greeting(move?: TrickMove) {
    return move === 'Hop' ? 'Celebrate' as const : 'Wave' as const;
}

export function welcomePose(moves: readonly TrickMove[], seconds: number, reduced: boolean) {
    const duration = Math.max(1, moves.length);
    const index = reduced ? 0 : Math.min(Math.floor(seconds), duration - 1);
    const move = moves[index];
    const progress = reduced ? .5 : Math.min(1, seconds - index);
    const still = move === 'Wiggle' ? .125 : move === 'Spin' ? .08 : .5;
    return {
        gesture: { name: greeting(move), progress },
        friend: computeTrickPose(move, reduced ? still : progress, false),
        finished: reduced || seconds >= duration
    };
}

function playWelcome(view: TrickStageView, explorer: Explorer, { house, trick }: Welcome) {
    const { scene, pivot, renderer, camera } = view.life;
    const model = new ExplorerModel(explorer);
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const side = house.left === 'Shell' ? 1 : -1;
    pivot.rotation.set(0, 0, 0);
    view.showHome(house);
    // Stand together in front of the porch, leaving the keepsake side clear even with a chair or bed.
    scene.rotation.y = -.09 * side;
    seatDrawing(pivot, -1.27, { ...house, left: 'Empty', right: 'Empty' });
    pivot.position.z = 2.05;
    const floor = pivot.position.y;
    model.rotation.y = Math.PI - .24 * side;
    model.position.set(side * 1.45, -1.27, 2.05);
    scene.add(model);
    let frame = 0;
    const start = performance.now();
    function draw(now: number) {
        const seconds = Math.max(0, now - start) / 1000;
        const { gesture, friend, finished } = welcomePose(trick?.moves ?? [], seconds, motion.matches);
        pivot.position.y = floor + friend.lift;
        pivot.rotation.set(0, friend.yaw, friend.roll);
        model.pose(seconds, { walking: false, reduced: motion.matches, gesture });
        renderer.render(scene, camera);
        if (!finished) {
            frame = requestAnimationFrame(draw);
        }
    }
    draw(start);
    return () => {
        cancelAnimationFrame(frame);
        model.removeFromParent();
        disposeTree(model);
    };
}

interface WelcomeProps extends Welcome {
    readonly drawing: WorldObject;
    readonly back: () => void;
    readonly skip: () => void;
}

export function HomeWelcome({ drawing, house, trick, back, skip }: WelcomeProps) {
    const { explorer } = useExplorer();
    const [take, replay] = useState(0);
    const { canvas, stage, failed } = useStage(drawing);
    useEffect(() => {
        if (stage.current) {
            return playWelcome(stage.current, explorer, { house, trick });
        }
    }, [drawing, stage, explorer, house, trick, take]);
    return (
        <>
            <div className="row">
                <strong>{drawing.name} · Shell Cove</strong>
                <button onClick={back}>Back</button>
            </div>
            {failed ? <p>Preview unavailable</p> : (
                <div className="welcome-stage">
                    <canvas ref={canvas} aria-label="Welcome home" />
                </div>
            )}
            <p>{greeting(trick?.moves[0])} · {trick?.name ?? 'Welcome home'}</p>
            <div className="companion-tools">
                {!failed && <button onClick={() => replay(take + 1)}>Again</button>}
                <button autoFocus className="primary" onClick={skip}>Skip</button>
            </div>
        </>
    );
}
