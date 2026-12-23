import type { PlayerArenaState } from '@ar-eye-hunter/arena-contracts.ts';
import type { ArenaDepartedPlayer } from '@ar-eye-hunter/arena-match.ts';

/**
 * Remembers how the room's arena last held each player who left it, also once they are back. Every page does, as any
 * of them can be the host when the match ends (D1245).
 */
export class ArenaDepartedPlayers {
    private present: readonly PlayerArenaState[] = [];
    private readonly departed = new Map<string, ArenaDepartedPlayer>();

    getDeparted(): readonly ArenaDepartedPlayer[] {
        return [...this.departed.values()];
    }

    observe(players: readonly PlayerArenaState[], nowEpochMs: number): void {
        for (const player of this.present) {
            if (!players.some((present) => present.sessionId === player.sessionId)) {
                this.departed.set(player.sessionId, { player, leftAtEpochMs: nowEpochMs });
            }
        }
        this.present = players;
    }
}
