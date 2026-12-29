import { CHECK_MS, needsReview, REVIEW_LIFETIME, STELLAR_DOMAIN, type AgentOperation, type AgentPolicy } from "../../web/src/data/agentProtocol.ts";
import type { HubState } from "../hub.ts";
import { fresh } from "./auth.ts";
import type { Outcome, send, confirm } from "./chain.ts";
import { AgentStore, log, type Agent } from "./database.ts";
import type { Decision } from "./muse.ts";
import { describeOperation, fingerprint, inspect, operationKey, type Reading } from "./policy.ts";

export interface WorkerIO {
  read(id: string): Promise<HubState>;
  decide?: (policy: AgentPolicy, reading: Reading) => Promise<Decision>;
  send: typeof send;
  confirm: typeof confirm;
}

const RETRY = 5 * 60_000;
const TIMEOUT = 180_000; // longer than the 120 s transaction window
const same = (a: AgentOperation, b: AgentOperation) => operationKey(a) === operationKey(b);

export class AgentWorker {
  private readonly busy = new Set<string>();
  private readonly due = new Map<string, { revision: string; at: number }>();
  private queue: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(private readonly store: AgentStore, private readonly io: WorkerIO, private readonly clock = Date.now) {}

  /** Stagger reads and bound concurrency. One slow model call cannot stop all
   * other treasuries. Only signed submissions share a sequence number. */
  poll() {
    if (this.stopped) return;
    const work = this.store.work();
    for (const id of this.due.keys()) if (!work.some(a => a.view.treasury === id)) this.due.delete(id);
    const now = this.clock();
    const ready = work.filter(({ view }) => {
      const next = this.due.get(view.treasury);
      return !this.busy.has(view.treasury) && (!next || next.revision !== view.revision || next.at <= now);
    }).sort((a, b) => (this.due.get(a.view.treasury)?.at ?? 0) - (this.due.get(b.view.treasury)?.at ?? 0));
    const agent = ready[0];
    if (!agent || this.busy.size >= 3) return;
    this.due.set(agent.view.treasury, { revision: agent.view.revision, at: now + CHECK_MS });
    void this.tick(agent.view.treasury).catch(() => console.error("Personal agent storage error."));
  }

  stop() { this.stopped = true; }
  get idle() { return this.busy.size === 0; }

  private current(agent: Agent) {
    const latest = this.store.get(agent.view.treasury);
    return !this.stopped && latest?.view.active && latest.view.revision === agent.view.revision;
  }

  private write(agent: Agent, edit: (current: Agent) => void) {
    return this.store.update(agent.view.treasury, agent.view.revision, edit);
  }

  private problem(agent: Agent, message: string, retry?: number) {
    this.write(agent, a => {
      a.view.issue = message;
      if (retry) a.retryAt = retry;
      log(a, this.clock(), "error", message, a.sending?.hash);
    });
  }

  private async read(agent: Agent) {
    const { owner, treasury } = agent.view;
    const st = await this.io.read(treasury);
    if (!fresh(st.now, this.clock())) throw new Error("Stale ledger.");
    if (st.owner !== owner) {
      this.store.revoke(treasury, owner);
      return;
    }
    if (this.current(agent)) return st;
  }

  async tick(id: string) {
    if (this.busy.has(id) || this.stopped) return;
    const agent = this.store.get(id);
    if (!agent || (!agent.view.active && !agent.sending)) return;
    this.busy.add(id);
    try {
      if (agent.sending) {
        const { hash, operation } = agent.sending;
        this.settle(id, hash, await this.io.confirm(hash, operation));
        return;
      }
      const st = await this.read(agent);
      if (!st) return;
      await this.evaluate(agent, st);
    } catch {
      this.problem(agent, agent.sending ? "Waiting for Stellar to confirm the previous submission." : "Could not read fresh treasury data. Retrying.");
    } finally {
      this.busy.delete(id);
    }
  }

  private async evaluate(agent: Agent, st: HubState) {
    const { policy, pending, treasury, revision } = agent.view;
    const now = this.clock();
    const reading = inspect(treasury, st, policy, agent.declined);
    const { low, due, blocked, options, message } = reading;
    const key = fingerprint([low, due, blocked, options]);
    const changed = key !== agent.decisionKey;
    this.write(agent, a => {
      a.view.checked = now;
      if (changed) {
        a.decisionKey = key;
        a.view.message = message;
        a.view.issue = null;
        if (low || blocked) log(a, now, "warning", message);
      } else {
        if (a.view.issue?.startsWith("Could not read")) a.view.issue = null;
        // A changing balance below the same threshold needs no new AI call.
        if (low && !pending) a.view.message = message;
      }
    });

    if (pending) {
      if (pending.expires <= now || !options.some(op => same(op, pending.operation))) {
        this.write(agent, a => {
          a.view.pending = null;
          a.approved = null;
          a.view.message = "The request expired or the treasury changed. Nothing was sent.";
          a.decisionKey = "";
          log(a, now, "warning", a.view.message);
        });
        return;
      }
      if (agent.approved === pending.id) await this.execute(agent, pending.operation);
      return;
    }
    if (!low && !blocked && !options.length) return;
    if (!this.io.decide) {
      if (policy.mode !== "watch") this.problem(agent, "Muse is unavailable. Monitoring continues without automatic actions.");
      return;
    }
    if (!changed && now < agent.retryAt) return;
    const retry = this.store.reserveMuse(treasury, now);
    if (retry) {
      this.write(agent, a => {
        a.retryAt = retry;
        if (retry - now > 60_000) a.view.issue = "Daily Muse limit reached. Monitoring continues until the next UTC day.";
        else a.view.message = message + " Waiting for the next Muse check.";
      });
      return;
    }
    // Save the retry time before making the request. A failed call or restart
    // does not start a loop of paid requests. A new opportunity has a new key.
    this.write(agent, a => { a.retryAt = now + RETRY; });
    let decision: Decision;
    try {
      decision = await this.io.decide(policy, reading);
    } catch {
      this.problem(agent, "Muse could not choose a valid action. Nothing was sent. Retrying in five minutes.");
      return;
    }
    if (!this.current(agent)) return;
    const { operation, reason } = decision;
    const at = this.clock();
    if (operation && (policy.mode === "watch" || !options.some(op => same(op, operation)))) {
      this.problem(agent, "The decision was outside your rules. Nothing was sent.");
      return;
    }
    this.write(agent, a => {
      a.view.issue = null;
      a.view.message = message;
      if (!operation) {
        // A watch alert needs one explanation per change, not one per poll.
        if (policy.mode === "watch" || !options.length) a.retryAt = Number.MAX_SAFE_INTEGER;
        log(a, at, "decision", "Muse chose to wait. " + reason);
      } else if (needsReview(policy, operation)) {
        const expires = at + REVIEW_LIFETIME;
        a.view.pending = { id: fingerprint([revision, operation, expires]), operation, expires, reason };
        log(a, at, "review", "Review requested. " + describeOperation(operation) + ". " + reason);
      } else {
        log(a, at, "decision", "Muse selected " + describeOperation(operation) + ". " + reason);
      }
    });
    if (operation && !needsReview(policy, operation)) await this.execute(agent, operation);
  }

  private execute(agent: Agent, operation: AgentOperation) {
    const queued = this.queue.then(async () => {
      if (!this.current(agent)) return;
      const { treasury, policy, pending } = agent.view;
      if (policy.mode === "watch" || (needsReview(policy, operation) && (!pending || agent.approved !== pending.id))) return;
      let hash: string | undefined;
      try {
        // Check everything again after waiting for Muse, the owner and the fee
        // account. The guard checks ownership and the instalment on the ledger.
        const st = await this.read(agent);
        if (!st) return;
        const eligible = inspect(treasury, st, policy, agent.declined).options;
        if (!eligible.some(op => same(op, operation))) throw new Error("Action changed.");
        const outcome = await this.io.send(treasury, st, operation, tx => {
          const now = this.clock();
          if (!this.current(agent) || !fresh(st.now, now) || (pending && pending.expires <= now)) throw new Error("No longer active.");
          if (hash && hash !== tx) throw new Error("Transaction changed.");
          if (!hash) {
            if (!this.write(agent, a => {
              if (a.sending) throw new Error("Already sending.");
              a.sending = { hash: tx, operation, at: now };
              a.view.pending = null;
              a.approved = null;
              a.view.message = "Waiting for Stellar to confirm this action.";
              log(a, now, "decision", a.view.message, tx);
            })) throw new Error("Stopped.");
            hash = tx;
          }
        });
        if (hash) this.settle(treasury, hash, outcome);
      } catch {
        if (hash) this.problem(agent, "Checking the submitted transaction before doing anything else.");
        else {
          this.write(agent, a => {
            a.view.pending = null;
            a.approved = null;
          });
          this.problem(agent, "The action could not be verified or prepared. Nothing was sent.", this.clock() + RETRY);
        }
      }
    });
    this.queue = queued.catch(() => {});
    return queued;
  }

  private settle(id: string, hash: string, outcome: Outcome) {
    const current = this.store.get(id);
    if (current?.sending?.hash !== hash) return;
    const { operation, at } = current.sending;
    const now = this.clock();
    if (outcome === "pending" && now - at < TIMEOUT) return;
    this.write(current, a => {
      a.sending = null;
      a.view.issue = null;
      const description = describeOperation(operation);
      if (outcome === "sent") {
        const crossChain = operation.kind === "transfer" || operation.domain !== STELLAR_DOMAIN;
        a.view.message = crossChain ? "Started on Stellar. " + description + ". Check treasury history for delivery."
          : "Confirmed on Stellar. " + description;
        log(a, now, "sent", a.view.message, hash);
      } else {
        a.view.issue = outcome === "pending" ? "Paused. Check the unconfirmed transaction before resuming." : "Stellar refused this action.";
        if (outcome === "pending") a.view.active = false;
        log(a, now, "error", a.view.issue + " " + description, hash);
      }
      a.retryAt = now + RETRY;
    });
  }
}
