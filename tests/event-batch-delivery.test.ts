import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import { collectionFixture } from './helpers/collectionFixture.ts';
import { createSession } from '../src/server/security/sessions.ts';
import { EventHub, latestEventSequence } from '../src/server/events.ts';

class Stream extends EventEmitter {
  writableLength = 0; writableEnded = false; destroyed = false;
  frames: string[] = [];
  setHeader() {} writeHead() {}
  write(frame: string) { this.frames.push(frame); }
  end() { this.writableEnded = true; this.emit('close'); }
}

test('one committed batch resolves access once per subscriber, preserves event order and rechecks the next batch', () => {
  const { db, admin, other } = collectionFixture();
  const hub = new EventHub(db), streams: Stream[] = [];
  try {
    for (const user of [admin, other]) {
      createSession(db, user.id, '1', 12);
      const hash = db.prepare('SELECT token_hash FROM sessions WHERE user_id=?').get(user.id)!.token_hash as string;
      const stream = new Stream(); streams.push(stream);
      hub.attach(stream as unknown as ServerResponse, latestEventSequence(db, admin.organizationId), { userId: user.id, sessionTokenHash: hash });
      stream.frames = [];
    }
    const insert = db.prepare('INSERT INTO event_log(topic,organization_id,payload_json,created_at) VALUES(?,?,?,?)');
    const seq = ['customer.changed', 'customer.ledger.changed', 'treasury.changed'].map(topic =>
      Number(insert.run(topic, admin.organizationId, '{"private":true}', new Date().toISOString()).lastInsertRowid));
    const before = JSON.stringify(db.prepare('SELECT id,current_balance_units,version FROM customers ORDER BY id').all());
    const prepare = db.prepare.bind(db);
    let authReads = 0;
    db.prepare = (sql: string) => { if (/SELECT u\.role, u\.organization_id,[\s\S]*?FROM sessions s/.test(sql)) authReads++; return prepare(sql); };
    hub.publishMany([...seq, seq[0]]);
    assert.equal(authReads, 2, 'Two subscribers need two access reads, rather than six for three events');
    assert.deepEqual(streams[0].frames.map(frame => Number(frame.match(/^id: (\d+)/)![1])), seq);
    assert.equal(streams[1].frames.length, 0, 'No source-account permission or assignment: no payload leak');
    db.prepare("INSERT INTO user_permissions(user_id,permission,allowed,updated_at) VALUES(?,'treasury.read',1,?)").run(other.id, new Date().toISOString());
    hub.publishMany(seq);
    assert.equal(authReads, 4, 'A new batch reads fresh permissions');
    assert.equal(streams[1].frames.length, 3);
    assert.ok(streams[1].frames.slice(0, 2).every(frame => frame.includes('event: financial.summary.changed') && !frame.includes('private')));
    assert.ok(streams[1].frames[2].includes('event: treasury.changed'));
    db.prepare('UPDATE sessions SET revoked_at=? WHERE user_id=?').run(new Date().toISOString(), other.id);
    hub.publishMany(seq);
    assert.equal(streams[1].writableEnded, true, 'Revocation closes the next batch immediately');
    assert.equal(JSON.stringify(db.prepare('SELECT id,current_balance_units,version FROM customers ORDER BY id').all()), before);
    db.prepare = prepare;
  } finally { hub.close(); db.close(); }
});
