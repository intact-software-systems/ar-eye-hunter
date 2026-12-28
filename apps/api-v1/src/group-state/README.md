# API-v1 Group-State Boundary Navigation Map

This directory owns the HTTP boundary for authoritative group state: route registration, request
decoding, the request-to-command translation, and error mapping. The durable service, mutation
pipeline, and dissemination owners live in `packages/shared-server/rallar-system/group-state`; this
map covers the api-v1 side a boundary change (flags, admission, response contracts) touches.

## Read First

1. [registerGroupStateRoutes](./register-group-state-routes.ts#registerGroupStateRoutes) installs
   the cohesive route families once: read, Quick Join, aggregate mutation, lifecycle, admission,
   membership, presence, publication grants, and topic subscriptions.
2. [toGroupStateCommand](./to-group-state-command.ts#toGroupStateCommand) is the canonical HTTP
   request-to-AppInbox command boundary for all authenticated group mutations.
3. [registerGroupAdmissionRoutes](./register-group-admission-routes.ts#registerGroupAdmissionRoutes)
   owns join, invite-accept, join-code-rotate, and invite create/revoke — the join-admission
   surface.
4. [registerGroupPresenceRoutes](./register-group-presence-routes.ts#registerGroupPresenceRoutes)
   owns presence connect, heartbeat, and disconnect.
5. [registerGroupStateReadRoutes](./register-group-state-read-routes.ts#registerGroupStateReadRoutes)
   owns list/point snapshot reads, event listing and the always-authenticated self-session
   topic subscription list;
   [readGroupSnapshotPointQuery](../routes/state-snapshot-read-query.ts#readGroupSnapshotPointQuery)
   decodes the revision-floored resync pull (`minGroupRevision`/`minPresenceRevision`).
6. [createStateApiResilienceMiddleware](../services/state-api/state-api-resilience-middleware.ts#createStateApiResilienceMiddleware)
   is the blanket `/api/state/*` limiter and circuit breaker every route here already sits behind.
   [createStateApiRequestQuota](../services/state-api/state-api-request-quota.ts#createStateApiRequestQuota)
   counts a call by the client a login check accepted it for, else by address (D1394).
7. [createGroupAdmissionQuota](../services/group-admission-rate-limit.ts#createGroupAdmissionQuota)
   is the family-scoped join-admission limiter guard (join, invite-accept, upsert-self member,
   presence connect) composing with the blanket middleware; over-limit answers `429` with
   the wait until the next one would pass in `Retry-After`, in whole seconds.
8. [ApiV1Configuration](../configuration/api-v1-configuration.ts) owns the single damped formation
   path and the operational default member cap passed through composition.
9. [toGroupStateErrorResponse](./group-state-route-errors.ts#toGroupStateErrorResponse) maps the
   read routes' typed policy denials and failures to HTTP responses;
   [toGroupMutationErrorResponse](./group-state-route-errors.ts#toGroupMutationErrorResponse) maps
   the mutation routes' ones, admission rate limits included.
10. [registerGroupPublicationRoutes](./register-group-publication-routes.ts#registerGroupPublicationRoutes)
    owns the publication grant and revoke routes.
11. [registerGroupTopicSubscriptionRoutes](./register-group-topic-subscription-routes.ts#registerGroupTopicSubscriptionRoutes)
    owns the self-session topic subscribe and unsubscribe routes, which answer the receipt's
    subscription outcome rather than a snapshot.

## Boundaries

Route handlers stay under 30 lines and delegate policy to the shared-server compute phase;
contractual request defaults live in `resources/api-v1-openapi.yaml` and are reapplied by the
boundary decoders.
