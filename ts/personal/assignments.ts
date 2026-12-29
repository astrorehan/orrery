import { DatabaseSync } from "node:sqlite";

export type Assignment = (treasury: string, task: "payouts" | "transfers") => string | undefined;

/** The shared Keeper and Pilot need only the owner's address for each task.
 * A pause keeps the assignment. Deleting it or switching to watch releases it.
 * This read-only connection never opens the database for creation. */
export function readAssignments(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  db.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=1000;");
  const query = db.prepare(`
    SELECT json_extract(body, '$.view.owner') AS owner,
           json_extract(body, '$.view.policy.payouts') AS payouts,
           json_extract(body, '$.view.policy.transfers') AS transfers
    FROM agents WHERE treasury=? AND json_extract(body, '$.view.policy.mode') IN ('review', 'auto')
  `);
  const assigned: Assignment = (treasury, task) => {
    const row = query.get(treasury);
    return row?.[task] === 1 ? String(row.owner) : undefined;
  };
  return { assigned, close: () => db.close() };
}
