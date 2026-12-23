import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';

import type { PSqlSql } from '../../../postgres/p-sql-sql.ts';
import type { RuntimeStateConditionalWrite } from '../../../runtime-state/compute-runtime-state-conditional-write.ts';
import { requireConditionalWrite } from '../../../runtime-state/optimistic-runtime-state-write.ts';
import { writeRuntimeStateConditional } from '../../../runtime-state/postgres/write-runtime-state-conditional.ts';
import type { RuntimeStateRepositoryLike } from '../../../runtime-state/runtime-state-repository.ts';
import type { GroupStateRepository } from '../../group-state/persistence/group-state-repository.ts';
import type { RtcTopologySnapshotRepository } from '../persistence/rtc-topology-snapshot-repository.ts';
import type { RtcTopologyPublicationRepository } from '../publication/rtc-topology-publication-repository.ts';
import { isDeadLinkInLayout } from './compute-rtc-dead-link-report.ts';
import type { RtcDeadLinkReportCommand } from './rtc-dead-link-report-command.ts';
import {
    decodeStoredRtcDeadLinkReport,
    RTC_DEAD_LINK_REPORTS_NAMESPACE,
    toRtcDeadLinkReportPlacesKeyPrefix,
    type StoredRtcDeadLinkReport
} from './stored-rtc-dead-link-report.ts';

/** Everything the admission of one report is judged by, read before the transaction. */
export interface RtcDeadLinkReportRead {
    readonly group: GroupSnapshot | null;
    /** The stored layout, and the one just before it when the stored one does not name the pair as neighbours. */
    readonly layouts: readonly RallarOverlayTopologySnapshot[];
    /** The rows of the user's places in the room, ended ones included. */
    readonly reportsOfUser: readonly StoredRtcDeadLinkReport[];
}

export namespace RtcDeadLinkReportRepository {
    export interface Dependencies {
        readonly runtimeStateRepository: RuntimeStateRepositoryLike;
        readonly groupStateRepository: Pick<GroupStateRepository, 'readSnapshot'>;
        readonly topologySnapshotRepository: Pick<RtcTopologySnapshotRepository, 'findSnapshot'>;
        readonly topologyPublicationRepository: Pick<
            RtcTopologyPublicationRepository,
            'findLatestPublicationOfVersion'
        >;
    }
}

export class RtcDeadLinkReportRepository {
    private readonly dependencies: RtcDeadLinkReportRepository.Dependencies;

    constructor(dependencies: RtcDeadLinkReportRepository.Dependencies) {
        this.dependencies = dependencies;
    }

    async readReport(command: RtcDeadLinkReportCommand): Promise<RtcDeadLinkReportRead> {
        const [group, layouts, reportsOfUser] = await Promise.all([
            this.dependencies.groupStateRepository.readSnapshot(command.groupRef),
            this.readLayouts(command),
            this.readReportsOfUser(command.groupRef, command.reporterPrincipalId)
        ]);
        return { group: group ?? null, layouts, reportsOfUser };
    }

    async writeReport(transaction: PSqlSql, write: RuntimeStateConditionalWrite): Promise<void> {
        requireConditionalWrite(await writeRuntimeStateConditional(transaction, write));
    }

    /**
     * Both ends of a dead link report it, and the first report can already have changed the layout, so the layout
     * just before the stored one counts too. Only its publication still holds that one: the stored row is replaced.
     */
    private async readLayouts(command: RtcDeadLinkReportCommand): Promise<readonly RallarOverlayTopologySnapshot[]> {
        const layout = await this.dependencies.topologySnapshotRepository.findSnapshot(command.groupRef);
        if (layout === undefined) {
            return [];
        }
        if (isDeadLinkInLayout(layout, command)) {
            return [layout];
        }
        const previous = await this.dependencies.topologyPublicationRepository.findLatestPublicationOfVersion(
            command.groupRef,
            layout.version - 1
        );
        return previous === undefined ? [layout] : [layout, previous.snapshot];
    }

    private async readReportsOfUser(
        groupRef: GroupRef,
        reporterPrincipalId: string
    ): Promise<readonly StoredRtcDeadLinkReport[]> {
        const [selection] = await this.dependencies.runtimeStateRepository.readRuntimeStateBatch([{
            selectorId: 'dead-link-report-places',
            kind: 'prefix',
            namespace: RTC_DEAD_LINK_REPORTS_NAMESPACE,
            keyPrefix: toRtcDeadLinkReportPlacesKeyPrefix(groupRef, reporterPrincipalId)
        }]);
        return selection.entries.map(decodeStoredRtcDeadLinkReport);
    }
}
