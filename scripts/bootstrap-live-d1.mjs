import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Official Live D1 bootstrap script for tutor-platform.
//
// Why this exists:
//   Migration 0087_financial_environment_boundary.sql hard-seeds
//   application_financial_environment(1, 'sandbox'). A brand-new Live D1
//   database must be pre-seeded with (1, 'live') BEFORE applying 0001..0087.
//   An existing Sandbox database must never be promoted in place.
//
// Usage:
//   Simulation (safe, in-memory SQLite only, zero remote calls):
//     node scripts/bootstrap-live-d1.mjs --simulate
//
//   Remote bootstrap (requires explicit user approval & brand-new empty D1 DB):
//     node scripts/bootstrap-live-d1.mjs --database-id <uuid> --confirm-live-bootstrap

const SANDBOX_DATABASE_ID = '4a08e9da-d5a3-4c45-8fa2-a9515d06c8e6';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROOT = resolve(import.meta.dirname, '..');
const MIGRATIONS_DIR = join(ROOT, 'cloudflare/migrations');

function listMigrations() {
  return readdirSync(MIGRATIONS_DIR)
    .filter((file) => /^\d+_.+\.sql$/.test(file))
    .sort();
}

function buildLiveSeedSql() {
  const boundarySql = readFileSync(join(MIGRATIONS_DIR, '0087_financial_environment_boundary.sql'), 'utf8');
  const beforeTriggers = boundarySql.split('CREATE TRIGGER')[0];
  if (!beforeTriggers.includes("VALUES(1,'sandbox')")) {
    throw new Error('unexpected_0087_seed_format');
  }
  return beforeTriggers
    .replace("VALUES(1,'sandbox')", "VALUES(1,'live')")
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .trim();
}

function listSchemaObjects(db) {
  return db
    .prepare(
      `SELECT type, name, tbl_name, sql FROM sqlite_master
       WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'
         AND name <> 'd1_migrations'
       ORDER BY type, name`,
    )
    .all();
}

function assertCanBootstrapLive(state) {
  if (state.environmentRow?.environment === 'sandbox') {
    throw new Error('financial_environment_already_sandbox');
  }
  if (state.environmentRow?.environment === 'live') {
    throw new Error('financial_environment_already_initialized');
  }
  if (state.migrationCount > 0) {
    throw new Error('database_has_applied_migrations');
  }
  if (state.paymentsRowCount > 0) {
    throw new Error('database_not_empty');
  }
  const nonEmptyUnexpectedTables = state.existingTables.filter(
    (name) => name !== 'd1_migrations' && name !== 'application_financial_environment',
  );
  if (nonEmptyUnexpectedTables.length > 0) {
    throw new Error(`database_has_existing_tables:${nonEmptyUnexpectedTables.join(',')}`);
  }
  if (state.existingTables.includes('application_financial_environment') && state.environmentRow) {
    throw new Error('financial_environment_already_present');
  }
}

function inspectSqliteDatabase(db) {
  const existingTables = db
    .prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'
       ORDER BY name`,
    )
    .all()
    .map((row) => String(row.name));

  const environmentRow = existingTables.includes('application_financial_environment')
    ? db.prepare('SELECT id, environment FROM application_financial_environment WHERE id = 1').get() ?? null
    : null;
  const migrationCount = existingTables.includes('d1_migrations')
    ? Number(db.prepare('SELECT COUNT(*) AS n FROM d1_migrations').get()?.n ?? 0)
    : 0;
  const paymentsRowCount = existingTables.includes('payments')
    ? Number(db.prepare('SELECT COUNT(*) AS n FROM payments').get()?.n ?? 0)
    : 0;

  return { existingTables, environmentRow, migrationCount, paymentsRowCount };
}

function bootstrapLiveSqlite(db, migrations, liveSeedSql) {
  const state = inspectSqliteDatabase(db);
  assertCanBootstrapLive(state);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(liveSeedSql);
  db.exec(`CREATE TABLE IF NOT EXISTS d1_migrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
  )`);
  const insertMigration = db.prepare('INSERT INTO d1_migrations (name) VALUES (?)');
  for (const file of migrations) {
    db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    insertMigration.run(file);
  }
}

function runSimulation() {
  const migrations = listMigrations();
  const liveSeedSql = buildLiveSeedSql();

  // (a) Positive: fresh empty DB -> live seed -> apply 0001..0087
  const freshLive = new DatabaseSync(':memory:');
  try {
    bootstrapLiveSqlite(freshLive, migrations, liveSeedSql);
    const envRow = freshLive.prepare('SELECT id, environment FROM application_financial_environment WHERE id = 1').get();
    assert.deepEqual({ id: envRow?.id, environment: envRow?.environment }, { id: 1, environment: 'live' });
    const migrationCount = Number(freshLive.prepare('SELECT COUNT(*) AS n FROM d1_migrations').get()?.n ?? 0);
    assert.equal(migrationCount, migrations.length);
    const fkViolations = freshLive.prepare('PRAGMA foreign_key_check').all();
    assert.equal(fkViolations.length, 0);
    const objectCount = listSchemaObjects(freshLive).length;
    assert.equal(objectCount, 232, `Expected 232 schema objects after 0001..0087, got ${objectCount}`);

    // (b) Negative 1: pre-seeded 'sandbox' DB must abort hard
    const sandboxDb = new DatabaseSync(':memory:');
    try {
      sandboxDb.exec(readFileSync(join(MIGRATIONS_DIR, '0087_financial_environment_boundary.sql'), 'utf8'));
      assert.throws(
        () => bootstrapLiveSqlite(sandboxDb, migrations, liveSeedSql),
        /financial_environment_already_sandbox/,
      );
      const stillSandbox = sandboxDb
        .prepare('SELECT environment FROM application_financial_environment WHERE id = 1')
        .get();
      assert.equal(stillSandbox?.environment, 'sandbox');
    } finally {
      sandboxDb.close();
    }

    // (c1) Negative 2: non-empty DB with existing payments row must abort without modifying data
    const paymentsDb = new DatabaseSync(':memory:');
    try {
      paymentsDb.exec('CREATE TABLE payments (id TEXT PRIMARY KEY, status TEXT NOT NULL)');
      paymentsDb.prepare('INSERT INTO payments (id, status) VALUES (?, ?)').run('pay_existing', 'paid');
      assert.throws(() => bootstrapLiveSqlite(paymentsDb, migrations, liveSeedSql), /database_not_empty/);
      const existing = paymentsDb.prepare('SELECT id, status FROM payments').all();
      assert.equal(existing.length, 1);
      assert.equal(existing[0]?.id, 'pay_existing');
      assert.equal(existing[0]?.status, 'paid');
    } finally {
      paymentsDb.close();
    }

    // (c2) Negative 3: non-empty DB with existing d1_migrations row must abort without modifying data
    const migrationsDb = new DatabaseSync(':memory:');
    try {
      migrationsDb.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL)');
      migrationsDb.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run('0001_initial.sql');
      assert.throws(
        () => bootstrapLiveSqlite(migrationsDb, migrations, liveSeedSql),
        /database_has_applied_migrations/,
      );
      const rows = migrationsDb.prepare('SELECT name FROM d1_migrations').all();
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.name, '0001_initial.sql');
    } finally {
      migrationsDb.close();
    }

    console.log(
      JSON.stringify({
        mode: 'simulate',
        ok: true,
        positive: {
          environment: envRow.environment,
          migrationsApplied: migrationCount,
          schemaObjectCount: objectCount,
          foreignKeyViolations: fkViolations.length,
        },
        negativeChecks: {
          sandboxRejected: true,
          existingPaymentsRejected: true,
          existingMigrationsRejected: true,
        },
      }),
    );
  } finally {
    freshLive.close();
  }
}

function runCf(args) {
  const cfBin = join(ROOT, 'node_modules/cf/bin/cf');
  return execFileSync(process.execPath, [cfBin, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function parseD1QueryResults(rawOutput) {
  const parsed = JSON.parse(rawOutput);
  if (Array.isArray(parsed)) {
    const first = parsed[0];
    if (first && Array.isArray(first.results)) return first.results;
    return parsed;
  }
  if (parsed && Array.isArray(parsed.results)) return parsed.results;
  if (parsed && Array.isArray(parsed.result) && Array.isArray(parsed.result[0]?.results)) {
    return parsed.result[0].results;
  }
  throw new Error('unexpected_cf_d1_query_output');
}

function cfQuery(databaseId, sql) {
  const output = runCf(['d1', 'query', databaseId, '--sql', sql]);
  return parseD1QueryResults(output);
}

function runRemoteBootstrap(databaseId) {
  if (!UUID_PATTERN.test(databaseId)) {
    throw new Error('invalid_database_id');
  }
  if (databaseId.toLowerCase() === SANDBOX_DATABASE_ID) {
    throw new Error('refusing_sandbox_database_id');
  }

  const migrations = listMigrations();
  const liveSeedSql = buildLiveSeedSql();

  const existingTables = cfQuery(
    databaseId,
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name`,
  ).map((row) => String(row.name));

  const environmentRow = existingTables.includes('application_financial_environment')
    ? cfQuery(databaseId, 'SELECT id, environment FROM application_financial_environment WHERE id = 1')[0] ?? null
    : null;
  const migrationCount = existingTables.includes('d1_migrations')
    ? Number(cfQuery(databaseId, 'SELECT COUNT(*) AS n FROM d1_migrations')[0]?.n ?? 0)
    : 0;
  const paymentsRowCount = existingTables.includes('payments')
    ? Number(cfQuery(databaseId, 'SELECT COUNT(*) AS n FROM payments')[0]?.n ?? 0)
    : 0;

  assertCanBootstrapLive({ existingTables, environmentRow, migrationCount, paymentsRowCount });

  cfQuery(databaseId, liveSeedSql);
  runCf(['d1', 'migrations', 'apply', databaseId, '--dir', './cloudflare/migrations']);

  const verifiedEnv = cfQuery(
    databaseId,
    'SELECT id, environment FROM application_financial_environment WHERE id = 1',
  )[0];
  assert.deepEqual(
    { id: verifiedEnv?.id, environment: verifiedEnv?.environment },
    { id: 1, environment: 'live' },
  );
  const verifiedMigrations = Number(cfQuery(databaseId, 'SELECT COUNT(*) AS n FROM d1_migrations')[0]?.n ?? 0);
  assert.equal(verifiedMigrations, migrations.length);
  const fkViolations = cfQuery(databaseId, 'PRAGMA foreign_key_check');
  assert.equal(fkViolations.length, 0);

  console.log(
    JSON.stringify({
      mode: 'remote-live-bootstrap',
      ok: true,
      databaseId,
      environment: 'live',
      migrationsApplied: verifiedMigrations,
      foreignKeyViolations: fkViolations.length,
    }),
  );
}

function parseArgs(argv) {
  let simulate = false;
  let confirmLiveBootstrap = false;
  let databaseId = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--simulate') {
      simulate = true;
    } else if (arg === '--confirm-live-bootstrap') {
      confirmLiveBootstrap = true;
    } else if (arg === '--database-id') {
      databaseId = argv[i + 1] ?? null;
      i += 1;
    } else if (arg.startsWith('--database-id=')) {
      databaseId = arg.slice('--database-id='.length);
    } else {
      throw new Error(`unknown_argument:${arg}`);
    }
  }

  return { simulate, confirmLiveBootstrap, databaseId };
}

function printUsage() {
  console.error(
    [
      'WARNING: Refusing to run without explicit mode flag.',
      'This script is for bootstrapping a BRAND-NEW EMPTY Live D1 database only.',
      'Never run it against the existing Sandbox database.',
      '',
      'Usage:',
      '  node scripts/bootstrap-live-d1.mjs --simulate',
      '  node scripts/bootstrap-live-d1.mjs --database-id <uuid> --confirm-live-bootstrap',
    ].join('\n'),
  );
}

try {
  const args = parseArgs(process.argv.slice(2));
  if (args.simulate && (args.confirmLiveBootstrap || args.databaseId)) {
    throw new Error('simulate_cannot_be_combined_with_remote_flags');
  }
  if (args.simulate) {
    runSimulation();
  } else if (args.confirmLiveBootstrap && args.databaseId) {
    runRemoteBootstrap(args.databaseId);
  } else {
    printUsage();
    process.exitCode = 2;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'bootstrap_failed');
  process.exitCode = 1;
}
