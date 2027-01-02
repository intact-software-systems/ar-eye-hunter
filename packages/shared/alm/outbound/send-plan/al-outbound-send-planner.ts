import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { toALMessageTrace } from '../../../al-contracts/trace/to-al-message-trace.ts';
import type { ALVolatileSessionBudget } from '../../volatile-budget/al-volatile-session-budget.ts';
import type { ALOutboundPlanner } from '../admission/al-outbound-admission-store.ts';
import { admitALOutboundOrderedTrackRate } from '../admission/sequencing/admit-al-outbound-ordered-track-rate.ts';
import {
    writeALOutboundRuntimeDiagnostic,
    type ALOutboundDispatchPlan,
    type ALOutboundMessageRuntime
} from '../al-outbound-message-runtime.ts';
import { admitALOutboundVolatileBudget } from '../lane/admit-al-outbound-volatile-budget.ts';
import type { ALOutboundStoreLane } from '../lane/al-outbound-store-lane.ts';

export namespace ALOutboundSendPlanner {
    export interface Dependencies<TPrepared>
        extends
            Pick<
                ALOutboundMessageRuntime.Dependencies<TPrepared>,
                'carrier' | 'clock' | 'diagnostics' | 'orderedTrackRate' | 'planOutgoingMessage'
            > {
        readonly volatileBudget: ALVolatileSessionBudget | undefined;
        readonly lanes: {
            readonly durable: ALOutboundStoreLane<TPrepared>;
            readonly volatile: ALOutboundStoreLane<TPrepared> | undefined;
            readonly checkpoint: ALOutboundStoreLane<TPrepared> | undefined;
        };
    }

    /** The lane one admission goes to and the planner its admission reads the plan through. */
    export interface Admission<TPrepared> {
        readonly lane: ALOutboundStoreLane<TPrepared>;
        readonly planner: ALOutboundPlanner<TPrepared>;
    }
}

/** Plans each message a page or server sends, charges the plan to the sender's limits and names the lane it goes to. */
export class ALOutboundSendPlanner<TPrepared> {
    private readonly dependencies: ALOutboundSendPlanner.Dependencies<TPrepared>;

    constructor(dependencies: ALOutboundSendPlanner.Dependencies<TPrepared>) {
        this.dependencies = dependencies;
    }

    /** Plans the message and states a congestion drop of that plan. */
    private planOutgoing(msg: ALMessage, fallbackCarrier: 'ws' | null): ALOutboundDispatchPlan<TPrepared> {
        const plan = this.dependencies.planOutgoingMessage(msg, undefined, fallbackCarrier ?? undefined);
        if (plan.congestionDrop !== undefined) {
            writeALOutboundRuntimeDiagnostic(this.dependencies.diagnostics, {
                kind: 'congestion',
                carrier: this.dependencies.carrier,
                cause: plan.congestionDrop.cause,
                action: 'drop',
                priority: plan.congestionDrop.priority,
                msgId: msg.id.msgId,
                atMs: this.dependencies.clock.nowMs(),
                ...toALMessageTrace(msg)
            });
        }
        return plan;
    }

    /** The plan of a live value, which counts against the session's volatile budget as a message in memory does. */
    planLiveValue(msg: ALMessage, fallbackCarrier: 'ws' | null): ALOutboundDispatchPlan<TPrepared> {
        return this.chargeVolatileBudget(this.planOutgoing(msg, fallbackCarrier));
    }

    private chargeVolatileBudget(plan: ALOutboundDispatchPlan<TPrepared>): ALOutboundDispatchPlan<TPrepared> {
        return admitALOutboundVolatileBudget({
            plan,
            budget: this.dependencies.volatileBudget,
            nowMs: this.dependencies.clock.nowMs()
        });
    }

    /**
     * Plans the message once and charges it to its ordered track's rate before the lane is chosen, so a refused send
     * commits nowhere. A planner that throws is left to the durable lane's admission, which plans it again and states
     * that failure where a single send always has.
     */
    planAdmission(msg: ALMessage, fallbackCarrier: 'ws' | null): ALOutboundSendPlanner.Admission<TPrepared> {
        const planOutgoingMessage: ALOutboundPlanner<TPrepared> = (planned, authority) =>
            this.dependencies.planOutgoingMessage(planned, authority, fallbackCarrier ?? undefined);
        let plan: ALOutboundDispatchPlan<TPrepared>;
        try {
            plan = this.planOutgoing(msg, fallbackCarrier);
        }
        catch {
            return { lane: this.dependencies.lanes.durable, planner: planOutgoingMessage };
        }
        const charged = admitALOutboundOrderedTrackRate({
            plan,
            orderedTrackRate: this.dependencies.orderedTrackRate,
            nowMs: this.dependencies.clock.nowMs()
        });
        const lane = this.resolveLaneForPlan(charged);
        const bounded = lane === this.dependencies.lanes.volatile
            ? this.chargeVolatileBudget(charged)
            : charged;
        return { lane, planner: toPlannedOnce(msg, bounded, planOutgoingMessage) };
    }

    /**
     * The lane a plan names. A checkpointed plan without a checkpoint pair stays in memory; a runtime with
     * one backend sends every plan to it.
     */
    resolveLaneForPlan(plan: ALOutboundDispatchPlan<TPrepared>): ALOutboundStoreLane<TPrepared> {
        switch (plan.lane) {
            case 'volatile':
                return this.dependencies.lanes.volatile ?? this.dependencies.lanes.durable;
            case 'checkpoint':
                return this.dependencies.lanes.checkpoint ?? this.dependencies.lanes.volatile ??
                    this.dependencies.lanes.durable;
            case 'durable':
                return this.dependencies.lanes.durable;
        }
    }
}

/** The plan the router already made for this message, so its admission does not plan it twice. */
function toPlannedOnce<TPrepared>(
    planned: ALMessage,
    plan: ALOutboundDispatchPlan<TPrepared>,
    planner: ALOutboundPlanner<TPrepared>
): ALOutboundPlanner<TPrepared> {
    return (msg, authority) =>
        msg === planned && authority === undefined
            ? plan
            : planner(msg, authority);
}
