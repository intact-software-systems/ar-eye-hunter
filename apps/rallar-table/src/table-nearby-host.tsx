import { NearbyHost, type NearbyHostProps } from '@shared-react/room-nearby/nearby-host.tsx';
import '@shared-react/room-nearby/nearby.css';

import { tableRollout } from './game-night/table-rollout.ts';

/** Every waiting screen of Rallar Table offers it here, so a site without Find nearby never shows it. */
export function TableNearbyHost(props: NearbyHostProps) {
    return tableRollout.nearby ? <NearbyHost {...props} /> : null;
}
