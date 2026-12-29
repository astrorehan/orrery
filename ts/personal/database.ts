import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { REVIEW_LIFETIME, type AgentCommand, type AgentEvent, type AgentOperation, type AgentView } from "../../web/src/data/agentProtocol.ts";

export const MAX_ACTIVE = 10;
const MAX_SAVED = 50;
const HISTORY = 60;
const DAY = 86_400_000;
export const MUSE_PER_DAY = 48;

export class RequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface Agent {
  view: AgentView;
  decisionKey: string;
  retryAt: number;
  approved: string | null;
  declined: string[];
  // The transaction hash is saved *before* the first network submission.
  // A restart must check this hash before it considers another action.
  sending: { hash: string; operation: AgentOperation; at: number } | null;
}

export function log(agent: Agent, at: number, kind: AgentEvent["kind"], message: string, hash?: string) {
  const history = agent.view.history;
  if (history[0]?.message === message && !hash && kind === "error") return;
  history.unshift({ at, kind, message, ...(hash && { hash }) });
  history.splice(HISTORY);
}

const revision = () => randomBytes(16).toString("hex");
const conflict = () => new RequestError(409, "The agent changed. Refresh its settings and try again.");

/** One service owns the file. All state changes are synchronous transactions.
 * No network operation or promise can hold a write lock. */
export class AgentStore {
  private readonly db: DatabaseSync;
  private lastCleanup = -1;
  constructor(file: string, readonly capacity = MAX_ACTIVE) {
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      PRAGMA journal_size_limit=2097152;
      PRAGMA wal_autocheckpoint=128;
      PRAGMA secure_delete=ON;
      PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS agents (
        treasury TEXT PRIMARY KEY, active INTEGER NOT NULL, body TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS usage (
        treasury TEXT PRIMARY KEY, day INTEGER NOT NULL, calls INTEGER NOT NULL, last_at INTEGER NOT NULL
      ) STRICT;
    `);
  }

  close() { this.db.close(); }

  private atomic<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  get(treasury: string): Agent | undefined {
    const row = this.db.prepare("SELECT body FROM agents WHERE treasury=?").get(treasury);
    if (row) return JSON.parse(String(row.body)) as Agent;
  }

  work(): Agent[] {
    const today = Math.floor(Date.now() / DAY);
    if (today !== this.lastCleanup) {
      this.db.prepare("DELETE FROM usage WHERE day < ?").run(today);
      this.lastCleanup = today;
    }
    return this.db.prepare("SELECT body FROM agents WHERE active=1 OR json_extract(body, '$.sending') IS NOT NULL").all()
      .map(row => JSON.parse(String(row.body)) as Agent);
  }

  available(): boolean {
    return Number(this.db.prepare("SELECT count(*) AS n FROM agents WHERE active=1").get()!.n) < this.capacity;
  }

  private put(agent: Agent) {
    this.db.prepare("INSERT OR REPLACE INTO agents(treasury, active, body) VALUES(?,?,?)")
      .run(agent.view.treasury, +agent.view.active, JSON.stringify(agent));
  }

  /** Apply an asynchronous result only to the revision that requested it. */
  update(id: string, rev: string, edit: (agent: Agent) => void): boolean {
    return this.atomic(() => {
      const agent = this.get(id);
      if (!agent || agent.view.revision !== rev) return false;
      edit(agent);
      this.put(agent);
      return true;
    });
  }

  /** A new owner never inherits another person's settings, consent or history. */
  revoke(id: string, oldOwner: string) {
    this.db.prepare("DELETE FROM agents WHERE treasury=? AND json_extract(body, '$.view.owner')=?").run(id, oldOwner);
  }

  /** Only after a fresh proof for this exact command. */
  apply(id: string, owner: string, command: AgentCommand, now: number): AgentView | null {
    return this.atomic(() => {
      let current = this.get(id);
      if (current && current.view.owner !== owner) {
        this.revoke(id, current.view.owner);
        current = undefined;
      }
      if (command.action === "view") return current?.view ?? null;
      if ((current?.view.revision ?? "") !== command.revision) throw conflict();
      if (command.action === "remove") {
        if (!current) throw conflict();
        this.revoke(id, owner);
        return null;
      }
      if (command.action === "save") {
        if (!current && Number(this.db.prepare("SELECT count(*) AS n FROM agents").get()!.n) >= MAX_SAVED) {
          throw new RequestError(409, "All testnet agent slots are in use.");
        }
        const active = current?.view.active ?? true;
        if (!current && !this.available()) throw new RequestError(409, "All active agent slots are in use.");
        const next: Agent = {
          view: {
            treasury: id, owner, revision: revision(), policy: command.policy, active, checked: null,
            message: active ? "Waiting for the first check." : "Paused.", issue: null, pending: null,
            history: current?.view.history ?? [],
          },
          decisionKey: "", retryAt: 0, approved: null, declined: [], sending: current?.sending ?? null,
        };
        log(next, now, "setup", current ? "Updated settings." : "Started the hosted agent.");
        this.put(next);
        return next.view;
      }
      if (!current) throw conflict();
      const view = current.view;
      if (command.action === "pause" || command.action === "resume") {
        const active = command.action === "resume";
        if (active === view.active) throw conflict();
        if (active && !this.available()) throw new RequestError(409, "All active agent slots are in use.");
        view.active = active;
        view.message = active ? "Resumed. Waiting for a new check." : "Paused. A submitted transaction can still finish.";
        view.checked = null;
        view.issue = null;
        current.approved = null;
        view.pending = null;
      } else if (command.action === "allow" || command.action === "decline") {
        const pending = view.pending;
        if (!view.active || !pending || pending.id !== command.proposal || pending.expires <= now || current.approved ||
            pending.expires > now + REVIEW_LIFETIME) throw conflict();
        if (command.action === "allow") {
          current.approved = pending.id;
          pending.authorized = true;
          view.message = "Approved once. Checking that the action is still available.";
        } else {
          current.declined = [JSON.stringify(pending.operation), ...current.declined].slice(0, 40);
          view.pending = null;
          view.message = "Skipped this action.";
        }
      }
      view.revision = revision();
      current.retryAt = 0;
      current.decisionKey = "";
      log(current, now, "setup", view.message);
      this.put(current);
      return view;
    });
  }

  /** Count attempts, including provider errors. Removing and creating an agent
   * cannot reset a treasury's daily allowance. Keep no past days. */
  reserveMuse(id: string, now: number): number {
    return this.atomic(() => {
      const day = Math.floor(now / DAY);
      const row = this.db.prepare("SELECT calls,last_at FROM usage WHERE treasury=? AND day=?").get(id, day);
      if (row && Number(row.calls) >= MUSE_PER_DAY) return (day + 1) * DAY;
      const calls = this.db.prepare("SELECT sum(calls) AS n FROM usage WHERE day=?").get(day);
      if (Number(calls?.n) >= this.capacity * MUSE_PER_DAY) return (day + 1) * DAY;
      if (row && now - Number(row.last_at) < 60_000) return Number(row.last_at) + 60_000;
      this.db.prepare("INSERT OR REPLACE INTO usage VALUES(?,?,?,?)").run(id, day, Number(row?.calls ?? 0) + 1, now);
      return 0;
    });
  }
}
