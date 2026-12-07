// The service admits one claim against the observed epoch, including when
// several players reach the reconnect deadline on the same heartbeat.
export function workshopDirectorCommand(view, seat, owner, compareDeadline) {
    const director = view.appointment;
    if (!director) {
        if (seat.principalId !== owner) return;
        if (!view.succession) return { operation: 'configure', expectedDirectorEpoch: 0, expectedRevision: 0,
            reconnectWindowMs: 5000, deputyWindowMs: 2000, deputyPrincipalId: null };
        return { operation: 'appoint', expectedDirectorEpoch: 0, targetPrincipalId: seat.principalId, targetSessionId: seat.sessionId };
    }
    const succession = view.succession;
    if (!succession || (seat.principalId === director.principalId && seat.sessionId === director.sessionId)) return;
    const loss = succession.loss;
    const end = succession.directorLeaseExpiresAtEpochMs;
    if (!loss && end === null) return;
    const reconnectUntil = loss?.reconnectUntilEpochMs ?? end + succession.reconnectWindowMs;
    if (compareDeadline(reconnectUntil) !== 'at-or-after') return;
    const deputyUntil = loss?.deputyUntilEpochMs ?? reconnectUntil + succession.deputyWindowMs;
    if (succession.deputyPrincipalId && !loss?.declined && compareDeadline(deputyUntil) !== 'at-or-after') {
        if (seat.principalId !== succession.deputyPrincipalId || compareDeadline(deputyUntil) !== 'before') return;
        return { operation: 'claim-deputy', expectedDirectorEpoch: director.epoch };
    }
    return { operation: 'claim-player', expectedDirectorEpoch: director.epoch };
}

export class WorkshopSuccession {
    view;
    reading;

    constructor(rooms, session, seat, compareDeadline, changed) {
        Object.assign(this, { rooms, session, seat, compareDeadline, changed });
    }

    observe(view) {
        if (!view || (this.view && view.revision < this.view.revision)) return;
        const previous = this.view?.appointment;
        this.view = view;
        if (view.appointment && view.appointment.epoch !== previous?.epoch) this.changed(view.appointment);
    }

    watch(signal) {
        return this.rooms.watchDirector(this.session.roomRef, observation => {
            if (observation.status === 'current') this.observe(observation.value);
        }, { signal });
    }

    refresh(signal) {
        if (!this.reading) this.reading = this.readAndClaim(signal).finally(() => { this.reading = null; });
        return this.reading;
    }

    async readAndClaim(signal) {
        const room = this.session.roomRef;
        this.observe(await this.rooms.readDirector(room, { signal }));
        const owner = this.session.snapshot().group.ownerPrincipalId;
        let command = workshopDirectorCommand(this.view, this.seat, owner, this.compareDeadline);
        while (command) {
            try {
                this.observe(await this.rooms.changeDirector(room, command, crypto.randomUUID(), { signal }));
            } catch (error) {
                this.observe(await this.rooms.readDirector(room, { signal }));
                if (command.operation === 'configure' && this.view.succession) {
                    command = workshopDirectorCommand(this.view, this.seat, owner, this.compareDeadline);
                    continue;
                }
                if ((this.view.appointment?.epoch ?? 0) <= command.expectedDirectorEpoch) throw error;
            }
            if (command.operation !== 'configure') return;
            command = workshopDirectorCommand(this.view, this.seat, owner, this.compareDeadline);
        }
    }
}
