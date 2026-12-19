import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';

// Input contains DDL/migration names only, collected through read-only D1 SQL.
// All migration execution below uses isolated in-memory SQLite databases.
const root=resolve(import.meta.dirname,'..');
const input=JSON.parse(readFileSync(resolve(root,process.argv[2]||'.agent/remote-schema-0044.json'),'utf8'));
const baselineNumber=Math.max(...input.migrations.map(m=>m.id));
const files=readdirSync(join(root,'cloudflare/migrations')).filter(f=>/^\d+_.+\.sql$/.test(f)).sort();
const baseline=files.filter(f=>Number(f.split('_')[0])<=baselineNumber);
const pending=files.filter(f=>Number(f.split('_')[0])>baselineNumber);
function normalize(sql) {
  // Ignore layout/comments only. Keep quoted values/identifiers and token
  // boundaries, so whitespace normalization cannot hide changed CHECK values.
  const tokens=(sql.match(/'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/|[A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|<>|!=|<=|>=|\|\||[^\s]/g)||[])
    .filter(token=>!token.startsWith('--')&&!token.startsWith('/*'));
  if(tokens.at(-1)===';') tokens.pop();
  return JSON.stringify(tokens);
}
const hash=value=>createHash('sha256').update(value).digest('hex');
const objects=db=>db.prepare(`SELECT type,name,tbl_name,sql FROM sqlite_master
  WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'
    AND name<>'d1_migrations' ORDER BY type,name`).all();
function compare(expected,actual) {
  const left=new Map(expected.map(o=>[o.type+':'+o.name,o]));
  const right=new Map(actual.map(o=>[o.type+':'+o.name,o]));
  const missing=[...left.keys()].filter(k=>!right.has(k));
  const extra=[...right.keys()].filter(k=>!left.has(k));
  const different=[];
  for(const [key,row] of left) {
    if(!right.has(key)) continue;
    const a=normalize(row.sql),b=normalize(right.get(key).sql);
    if(a===b) continue;
    let offset=0;while(offset<a.length&&offset<b.length&&a[offset]===b[offset]) offset++;
    different.push({key,expectedSha256:hash(a),actualSha256:hash(b),firstDifference:{offset,
      expected:a.slice(Math.max(0,offset-30),offset+110),actual:b.slice(Math.max(0,offset-30),offset+110)}});
  }
  return {matches:!missing.length&&!extra.length&&!different.length,missing,extra,different};
}
const local=new DatabaseSync(':memory:');
const clone=new DatabaseSync(':memory:');
try {
  local.exec('PRAGMA foreign_keys=ON');clone.exec('PRAGMA foreign_keys=ON');
  for(const file of baseline) local.exec(readFileSync(join(root,'cloudflare/migrations',file),'utf8'));
  const migrationNamesMatch=JSON.stringify(baseline)===JSON.stringify(input.migrations.map(m=>m.name));
  const baselineComparison=compare(objects(local),input.schema);
  const order={table:0,view:1,index:2,trigger:3};
  for(const item of [...input.schema].sort((a,b)=>order[a.type]-order[b.type]||a.name.localeCompare(b.name))) {
    if(!/^CREATE\s+(?:UNIQUE\s+)?(?:TABLE|VIEW|INDEX|TRIGGER)\b/i.test(item.sql.trim())) throw new Error('Unexpected schema object: '+item.name);
    clone.exec(item.sql);
  }
  for(const file of pending) {
    const sql=readFileSync(join(root,'cloudflare/migrations',file),'utf8');
    local.exec(sql);clone.exec(sql);
  }
  const upgradedComparison=compare(objects(local),objects(clone));
  const foreignKeyViolations=clone.prepare('PRAGMA foreign_key_check').all();
  const report={scope:'DDL-only comparison and in-memory upgrade; no customer data or remote writes',
    normalization:'SQL token stream; layout/comments ignored; quoted values/identifiers preserved',
    baselineNumber,remoteObjectCount:input.schema.length,migrationNamesMatch,baselineComparison,
    pendingCount:pending.length,pending,upgradedComparison,foreignKeyViolations};
  mkdirSync(join(root,'.agent'),{recursive:true});
  writeFileSync(join(root,'.agent/schema-baseline-comparison.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({baselineNumber,migrationNamesMatch,baselineMatches:baselineComparison.matches,
    pendingCount:pending.length,remoteCloneUpgradeMatches:upgradedComparison.matches,
    foreignKeyViolations:foreignKeyViolations.length,
    baselineDifferences:baselineComparison.different.map(d=>d.key),baselineMissing:baselineComparison.missing,
    baselineExtra:baselineComparison.extra,upgradeDifferences:upgradedComparison.different.map(d=>d.key),
    report:'.agent/schema-baseline-comparison.json'}));
  if(!migrationNamesMatch||!baselineComparison.matches||!upgradedComparison.matches||foreignKeyViolations.length) process.exitCode=1;
} finally {local.close();clone.close();}
