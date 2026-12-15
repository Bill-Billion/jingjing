'use strict';

const {randomUUID}=require('node:crypto');
const {id,error}=require('../party/policy');
const {digest}=require('../governance/content');
const {one,parse}=require('../artists/context');

function decode(row) {
  if (!row) return null;
  const data=parse(row.data_json);
  if (digest(data)!==row.data_sha256) throw error('STORED_CONTENT_MISMATCH',503);
  return {...row,data};
}

async function find(tx,kind,scope) {
  return decode(await one(tx,'SELECT * FROM phase3_records WHERE kind=? AND singleton_id=? FOR UPDATE',[kind,id(scope)]));
}

async function get(tx,kind,recordId) {
  const record=decode(await one(tx,'SELECT * FROM phase3_records WHERE kind=? AND id=? FOR UPDATE',[kind,id(recordId)]));
  if (!record) throw error('PHASE3_RECORD_NOT_FOUND',404);
  return record;
}

async function history(tx,a,r) {
  await tx.execute('INSERT INTO phase3_history(record_id,object_version,actor_account_id,current_status,data_json,data_sha256) VALUES(?,?,?,?,?,?)',
    [r.id,r.object_version,a.id,r.current_status,JSON.stringify(r.data),digest(r.data)]);
}

async function insert(tx,a,{kind,scope,party,status,data,singleton=false}) {
  const r={id:randomUUID(),kind,scope_id:scope,owner_party_id:party,created_by:a.id,current_status:status,object_version:1,data};
  await tx.execute('INSERT INTO phase3_records(id,kind,scope_id,singleton_id,owner_party_id,created_by,current_status,data_json,data_sha256) VALUES(?,?,?,?,?,?,?,?,?)',
    [r.id,kind,scope,singleton?scope:null,party,a.id,status,JSON.stringify(data),digest(data)]);
  await history(tx,a,r);
  return r;
}

async function save(tx,a,r,status,data) {
  const next={...r,current_status:status,object_version:r.object_version+1,data};
  if (next.object_version>=4294967295) throw error('OBJECT_VERSION_EXHAUSTED',409);
  const [result]=await tx.execute('UPDATE phase3_records SET current_status=?,object_version=?,data_json=?,data_sha256=? WHERE id=? AND object_version=?',
    [status,next.object_version,JSON.stringify(data),digest(data),r.id,r.object_version]);
  if (result.affectedRows!==1) throw error('VERSION_CONFLICT',412);
  await history(tx,a,next);
  return next;
}

function match(record,expected) {
  if ((record?.object_version||0)!==expected) throw error('VERSION_CONFLICT',412);
}

function pagination(input) {
  const cursor=input.after||'',limit=input.limit??20;
  if (cursor) id(cursor);
  if (!Number.isInteger(limit)||limit<1||limit>100) throw error('INVALID_LIMIT',400);
  return [cursor,limit];
}

module.exports={decode,find,get,insert,save,match,pagination};
