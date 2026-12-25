import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { PUBLICATION_WORKLOAD_HOSTED_POINTS } from '../../../../apps/rallar-black-box/src/hetzner/publication-workload-manifest-entries.ts';
import { PUBLICATION_WORKLOAD_LOCAL_POINTS } from '../../../../tests/playwright/rallar-black-box/publication-workload-local-points.ts';
import { createRooms } from './publication-workload-test-point.ts';

/**
 * The SHA-256 of each point's rooms as JSON, printed by this test over the family's code at `bdf3f7436`, before a window
 * could be observed; a point added since is not pinned. A change that means to alter a point's recipes prints its new hashes the same way.
 */
const RECIPE_HASHES: Readonly<Record<string, string>> = {
    'first-rung-rtc': 'ae1d4d32a790dab7cbc48c38fe572a393e5d955bcbb674feecc8a0e1c934fa6b',
    'first-rung-rtc-loss': '3352bfc5d78388318c59406a324df1f8b0b662ece4d6c356bdbc019fe70fcae5',
    'first-rung-rtc-with-ws-fallback': 'be6a50d7ffc451ae6eff645eb5341b0c7e2ff1ce2b51df5f4a911628e2e6fcab',
    'first-rung-rtc-with-ws-fallback-loss': 'f0a2ae12aa0a48bb11c1677a44ca2a911df0c97e22f9b2c679d876b789eed21c',
    'first-rung-ws': 'e511cf665e25ff36feef298b0e274e529b93dcdb579d6ad5c5c79d6232d1c3e2',
    'first-rung-ws-loss': '60a27d6bec88224042c59bb73f9de45fd53d2d227ce9f632ff1e8f11f40f8ee0',
    'granted-one-room': '442dc9e6bf99fdb8101f707384cc9aaf88335660a53f8b74e113b83662bdd65e',
    'granted-subscription-churn': '96cf71969fbe7b684796335080203baec645d52dc645d4a59f223135208208e1',
    'granted-subscription-churn-ws': '3d2bbc009ce230baf01820024f23e658d3a0e38d305021b133da9205624093ba',
    'one-room': '7ae13f047cf5054b67523125639b5e1070e4921c438451cc1b16331e4da03e5e',
    'one-room-above-cadence': '13fa202b4407903e35a4eec441aab4a65fbb17588b355b51c2e26182995e6818',
    'one-room-at-cadence': '47aa3518cba03a8134237f089e53783cda8dd2c84666dc038b300c937fb7ca40',
    'one-room-churn': '310aa9f8c14810cbf33326c16db2c8435431e2581a4964c091660ae904e08ca2',
    'one-room-lateness': 'bbe0c9a860c9ec39d17ea0caac3b349878000522a4edc7b34ba559ee8a2f5f32',
    'one-room-motion-frames': '07d318905dfe39f922cbd81ff082b9e6c2ad2efef3472c849d99eee68a2f496b',
    'one-room-pose-frames': '0f27647323eb0f108daf81ab4b4a759126c6e63e5ebe1ff06ec9d1a9a9dc8c65',
    'one-room-rtc-loss': '889879b96e8f0a1be33ebc304cc2bbf72bb6a6357aa6a8a9512554d171bd7218',
    'one-room-snapshot-frames': '29e50289c17cf460b120bbc282e61296cb318305e2ceca85cd5e40f8bcd73231',
    'one-room-ws-loss': '6accd727da77fee1236b867d8732ae0a5df29525d9506ea8cafa66f2a427e859',
    'six-agent-churn': '232136c2c7074fd14240441fff3b76f5f95bb38f867ddc5919bd2ea458ac5923',
    'two-rooms': 'efb941fc6d24f16b0bb31162cfc384d8ad7e06f238d8f6b4c235f6389423f551'
};

describe('the recipes of the points older than the observed window', () => {
    it('are byte for byte those the family built before a window could be observed', () => {
        const points = [...PUBLICATION_WORKLOAD_LOCAL_POINTS, ...PUBLICATION_WORKLOAD_HOSTED_POINTS.map(({ point }) => point)];

        expect(Object.fromEntries(points.map(({ name, parameters }) => [
            name,
            createHash('sha256').update(JSON.stringify(createRooms(parameters))).digest('hex')
        ]))).toMatchObject(RECIPE_HASHES);
    });
});
