import type { AdminOperationUseCases } from '@shared-server/rallar-system/admin-operations/admin-operation-use-cases.ts';
import {
    ADMIN_PRUNE_EXPIRED_CATEGORIES,
    type AdminPruneExpiredCategory,
    type AdminPruneExpiredRequest,
    type AdminTopologyRecomputeRequest
} from '@shared/api/admin-operations-types.ts';
import {
    fromCanonicalGroupTopologyConfigPatch,
    toCanonicalGroupTopologyConfigPatch
} from '@shared/api/group-topology-config-canonical.ts';
import { assertValidRallarGroupRef } from '@shared/api/rallar-validation.ts';
import type { Hono } from 'hono';

import {
    type JsonWireObject,
    type JsonWireValue
} from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { withAdminMutationJson, type AdminMutationRouteDependencies } from './with-admin-mutation-json.ts';

type AdminOperationMutationRouteUseCases = Pick<
    AdminOperationUseCases,
    'topologyRecompute' | 'prune' | 'crdtCompact' | 'crdtLifecycle' | 'crdtErase'
>;

export interface AdminOperationMutationRouteDependencies extends AdminMutationRouteDependencies {
    readonly operations: AdminOperationMutationRouteUseCases;
}

export function registerAdminOperationMutationRoutes(
    app: Hono,
    dependencies: AdminOperationMutationRouteDependencies
): void {
    app.post(
        '/api/admin/operations/topology/recompute/requests/:requestId',
        (context) =>
            withAdminMutationJson(
                context,
                dependencies,
                (input) =>
                    dependencies.operations.topologyRecompute.run({
                        ...input,
                        request: readTopologyRecomputeRequest(input.request)
                    })
            )
    );
    app.post(
        '/api/admin/operations/maintenance/prune-expired/requests/:requestId',
        (context) =>
            withAdminMutationJson(
                context,
                dependencies,
                (input) =>
                    dependencies.operations.prune.run({
                        ...input,
                        request: readAdminPruneExpiredRequest(input.request)
                    })
            )
    );
    app.post(
        '/api/admin/operations/crdt/compact/requests/:requestId',
        (context) =>
            withAdminMutationJson(
                context,
                dependencies,
                (input) => dependencies.operations.crdtCompact.run(input)
            )
    );
    app.post(
        '/api/admin/operations/crdt/lifecycle/requests/:requestId',
        (context) =>
            withAdminMutationJson(
                context,
                dependencies,
                (input) => dependencies.operations.crdtLifecycle.run(input)
            )
    );
    app.post(
        '/api/admin/operations/crdt/erase/requests/:requestId',
        (context) =>
            withAdminMutationJson(
                context,
                dependencies,
                (input) => dependencies.operations.crdtErase.run(input)
            )
    );
}

function readTopologyRecomputeRequest(value: JsonWireValue): AdminTopologyRecomputeRequest {
    const request = readJsonObject(value, 'Admin topology recompute request');
    const publish = request.publish;
    if (publish !== undefined && typeof publish !== 'boolean') {
        throw new TypeError('Admin topology recompute publish must be a boolean');
    }
    const reason = request.reason;
    if (reason !== undefined && typeof reason !== 'string') {
        throw new TypeError('Admin topology recompute reason must be a string');
    }
    return {
        groupRef: assertValidRallarGroupRef(request.groupRef, '$.groupRef'),
        ...(publish === undefined ? {} : { publish }),
        ...(request.options === undefined
            ? {}
            : {
                options: fromCanonicalGroupTopologyConfigPatch(
                    toCanonicalGroupTopologyConfigPatch(request.options)
                )
            }),
        ...(reason === undefined ? {} : { reason })
    };
}

function readAdminPruneExpiredRequest(value: JsonWireValue): AdminPruneExpiredRequest {
    const request = readJsonObject(value, 'Admin prune request');
    const dryRun = request.dryRun;
    if (dryRun !== undefined && typeof dryRun !== 'boolean') {
        throw new TypeError('Admin prune dryRun must be a boolean');
    }
    const reason = request.reason;
    if (reason !== undefined && typeof reason !== 'string') {
        throw new TypeError('Admin prune reason must be a string');
    }
    return {
        ...(request.categories === undefined
            ? {}
            : { categories: readAdminPruneCategories(request.categories) }),
        ...(request.appData === undefined
            ? {}
            : { appData: readAdminPruneAppData(request.appData) }),
        ...(dryRun === undefined ? {} : { dryRun }),
        ...(reason === undefined ? {} : { reason })
    };
}

function readAdminPruneCategories(value: JsonWireValue): readonly AdminPruneExpiredCategory[] {
    if (!Array.isArray(value)) {
        throw new TypeError('Admin prune categories must be an array');
    }
    return value.map((category) => {
        if (!isAdminPruneExpiredCategory(category)) {
            throw new TypeError('Admin prune category is invalid');
        }
        return category;
    });
}

function readAdminPruneAppData(
    value: JsonWireValue
): NonNullable<AdminPruneExpiredRequest['appData']> {
    const appData = readJsonObject(value, 'Admin prune appData');
    const namespace = appData.namespace;
    const storeName = appData.storeName;
    if (namespace !== undefined && typeof namespace !== 'string') {
        throw new TypeError('Admin prune appData namespace must be a string');
    }
    if (storeName !== undefined && typeof storeName !== 'string') {
        throw new TypeError('Admin prune appData storeName must be a string');
    }
    return {
        ...(namespace === undefined ? {} : { namespace }),
        ...(storeName === undefined ? {} : { storeName })
    };
}

function readJsonObject(value: JsonWireValue, label: string): JsonWireObject {
    if (!isJsonObject(value)) {
        throw new TypeError(`${label} must be an object`);
    }
    return value;
}

function isJsonObject(value: JsonWireValue): value is JsonWireObject {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isAdminPruneExpiredCategory(
    value: JsonWireValue
): value is AdminPruneExpiredCategory {
    return ADMIN_PRUNE_EXPIRED_CATEGORIES.some((category) => category === value);
}
