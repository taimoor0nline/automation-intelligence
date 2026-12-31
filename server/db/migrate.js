require('dotenv').config();
const fs=require('fs');
const path=require('path');
const crypto=require('crypto');
const db=require('./index');
// Fingerprint of a migration file. Line endings do not count: Git on Windows (core.autocrlf) can turn \n into \r\n
// on checkout, which changes the bytes but not the SQL. A real change to the SQL still changes the fingerprint.
const sha=(text)=>crypto.createHash('sha256').update(text).digest('hex');
const lfText=(sql)=>sql.replace(/^﻿/,'').replace(/\r\n/g,'\n');
const fingerprint=(sql)=>sha(lfText(sql));
// Fingerprints saved before this rule were taken of the file as it was then (with \n or with \r\n): all forms match.
// Applied migrations whose comment lines were edited later (comment-edits.json): the previous fingerprint is still
// accepted, but only while the SQL without comment lines is exactly the one recorded. Any real SQL change still stops.
const COMMENT_EDITS=(()=>{try{return JSON.parse(fs.readFileSync(path.join(__dirname,'comment-edits.json'),'utf8')).files||{};}catch{return {};}})();
const withoutComments=(sql)=>lfText(sql).split('\n').filter(line=>!/^\s*--/.test(line)).join('\n');
const onlyCommentsChanged=(file,saved,sql)=>{const e=COMMENT_EDITS[file];return !!e&&e.previous.includes(saved)&&sha(withoutComments(sql))===e.sql;};
const sameMigration=(saved,sql,file)=>{const lf=lfText(sql);return saved===sha(lf)||saved===sha(lf.replace(/\n/g,'\r\n'))||saved===sha(sql)||onlyCommentsChanged(file,saved,sql);};

async function main(){
 if(!db.isConfigured())throw new Error('DATABASE_URL is not configured.');
 const pool=db.getPool();
 const client=await pool.connect();
 try{
  await client.query('select pg_advisory_lock($1)',[74021819]);
  await client.query(`create table if not exists schema_migrations (
   filename text primary key, checksum text not null, applied_at timestamptz not null default now()
  )`);
  const files=fs.readdirSync(__dirname).filter(name=>/^\d+.*\.sql$/i.test(name)).sort();
  const baseline=String(process.env.TESTNEXUS_MIGRATION_BASELINE||'').trim();
  if(baseline){
   if(!/^\d+.*\.sql$/i.test(baseline)||!files.includes(baseline))throw new Error('Unknown baseline migration: '+baseline);
   if(process.env.TESTNEXUS_CONFIRM_BASELINE!=='I_HAVE_VERIFIED_SCHEMA')throw new Error('Set TESTNEXUS_CONFIRM_BASELINE=I_HAVE_VERIFIED_SCHEMA after verifying existing database schema.');
   const recorded=await client.query('select count(*)::int as total from schema_migrations');
   if(recorded.rows[0].total)throw new Error('Baseline is only allowed before any migrations have been recorded.');
   const existing=await client.query("select to_regclass('public.test_sessions') as sessions,to_regclass('public.test_runs') as runs");
   if(!existing.rows[0].sessions||!existing.rows[0].runs)throw new Error('Baseline requires an existing TestNexus database schema.');
   await client.query('begin');
   try{
    for(const file of files){if(file>baseline)break;const sql=fs.readFileSync(path.join(__dirname,file),'utf8');const checksum=fingerprint(sql);await client.query('insert into schema_migrations(filename,checksum) values($1,$2)',[file,checksum]);}
    await client.query('commit');
   }catch(error){await client.query('rollback');throw error;}
   console.log('[db:migrate] existing schema baselined through '+baseline);
  }
  for(const file of files){
   const sql=fs.readFileSync(path.join(__dirname,file),'utf8');
   const checksum=fingerprint(sql);
   const previous=await client.query('select checksum from schema_migrations where filename=$1',[file]);
   if(previous.rowCount){
    if(!sameMigration(previous.rows[0].checksum,sql,file))throw new Error('Applied migration changed: '+file+'. Create a new migration rather than editing an applied file.');
    console.log('[db:migrate] skipping '+file);
    continue;
   }
   console.log('[db:migrate] applying '+file);
   await client.query('begin');
   try{
    await client.query(sql);
    await client.query('insert into schema_migrations(filename,checksum) values($1,$2)',[file,checksum]);
    await client.query('commit');
   }catch(error){await client.query('rollback');throw error;}
  }
  console.log('[db:migrate] complete');
 }finally{
  try{await client.query('select pg_advisory_unlock($1)',[74021819]);}finally{client.release();await pool.end();}
 }
}
main().catch(error=>{console.error('[db:migrate]',error);process.exitCode=1;});
