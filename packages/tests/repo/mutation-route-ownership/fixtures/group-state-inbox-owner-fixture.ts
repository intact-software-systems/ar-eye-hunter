// Parsed as a source override at GROUP_OWNER_PATH by mutation-routing analyzer tests.
export const GROUP_OWNER_FIXTURE_SOURCE = `
import { AppInboxType } from '../app-inbox/app-inbox-contracts.ts';
import { writeGroupSessionCleanup } from './presence/group-presence-service.ts';
import { GROUP_MUTATION_INBOX_TYPES } from './group-state-inbox-contracts.ts';

export class GroupStateInboxService {
    private registerMessageHandlers(): void {
        for (
            const type of GROUP_MUTATION_INBOX_TYPES.filter(
                (candidate) => candidate !== AppInboxType.GROUP_PRESENCE_SESSION_CLEANUP
            )
        ) {
            this.handlers.registerHandler({
                type,
                decodeCommand: (value) => value,
                encodeResult: (result) => result,
                writeQueuedCommand: async (_command, context) =>
                    await this.groupStateInboxHandler.writeQueuedGroupStateMutation(context)
            });
        }
        this.handlers.registerHandler({
            type: AppInboxType.GROUP_PRESENCE_SESSION_CLEANUP,
            decodeCommand: (value) => value,
            encodeResult: (result) => result,
            writeQueuedCommand: async (payload, context) =>
                await writeGroupSessionCleanup({ payload, context })
        });
    }
}
`;
