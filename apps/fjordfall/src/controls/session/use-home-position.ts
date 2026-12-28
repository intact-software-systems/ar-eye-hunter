import { useEffect, useRef, useState } from 'react';

import type { WorldObject } from '../../world/fjord-world.ts';
import type { PlayControls } from '../play-session.tsx';

function awayFromHome(home: WorldObject, point: WorldObject | string, tolerance: number) {
    if (typeof point === 'string' || point.turns !== home.turns) {
        return true;
    }
    const change = Math.hypot(
        (point.headingOffset ?? 0) - (home.headingOffset ?? 0),
        point.x - home.x,
        point.z - home.z,
        (point.height ?? 0) - (home.height ?? 0),
        (point.swim?.homeDepth ?? .12) - (home.swim?.homeDepth ?? .12)
    );
    return change > tolerance;
}

interface NearbyHome {
    readonly source: WorldObject;
    readonly nearby: WorldObject;
    readonly distance: number;
    readonly sample: number;
}

function stale(offer: NearbyHome, source: WorldObject, sample: number) {
    return offer.source !== source || offer.sample !== sample;
}

export function useHomePosition({ props: { studio }, session }: PlayControls, item: WorldObject) {
    const homeSample = useRef<number | undefined>(undefined);
    const [kept, confirm] = useState<WorldObject>();
    const [issue, report] = useState('');
    const [offer, suggest] = useState<NearbyHome>();
    const [away, setAway] = useState(false);
    useEffect(() => {
        // Taking control of a roaming fish must still offer Return home. A fish launched
        // at home, however, can drift in the current before the player touches a control.
        if (homeSample.current === undefined && !awayFromHome(item, session.steeredHome(item), .1)) {
            homeSample.current = session.input.steeringSamples;
        }
        const id = setInterval(() => {
            const steered = session.input.steeringSamples !== homeSample.current;
            if (offer && stale(offer, item, session.input.steeringSamples)) {
                suggest(undefined);
                report('');
            }
            if (kept && steered) {
                confirm(undefined);
            }
            setAway(steered && awayFromHome(item, session.steeredHome(item), .0001));
        }, 300);
        return () => clearInterval(id);
    }, [session.steeredHome, session.input, item, kept, offer]);
    function choose(keep: boolean) {
        const sample = session.input.steeringSamples;
        suggest(undefined);
        if (keep && offer && stale(offer, item, sample)) {
            report('');
            return;
        }
        const point = keep ? session.steeredHome(item) : undefined;
        if (typeof point === 'string') {
            report(point);
            return;
        }
        const next = keep ? offer?.nearby ?? point : undefined;
        const message = studio.homeInPlay(item, next);
        if (typeof message !== 'string') {
            report(message.issue);
            suggest({ ...message, source: item, sample });
            return;
        }
        report(message);
        if (message) {
            return;
        }
        const saved = next && studio.snapshot().world.objects.find((object) => object.id === next.id);
        homeSample.current = session.input.steeringSamples;
        confirm(saved);
        setAway(false);
        session.input.clear();
        session.restart();
    }
    return { accepted: kept === item, away, issue, choose, confirm, distance: offer?.distance };
}
