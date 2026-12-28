import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import type { TournamentCommand } from '../../src/tournament/roster.ts';

export function isPaused(feature: 'registration' | 'pairing' | 'assignments') {
    return process.env['TABLE_' + feature.toUpperCase()] === 'false' ||
        existsSync(join(homedir(), '.rallar', 'table', 'pause-' + feature));
}

export function pilotRestriction(command: TournamentCommand) {
    switch (command.type) {
        case 'add':
        case 'register':
        case 'claim':
        case 'create':
            return isPaused('registration') ? 'New registrations are paused.' : null;
        case 'physical':
        case 'call':
            return isPaused('assignments') ? 'New assignments are paused.' : null;
        default:
            return null;
    }
}
