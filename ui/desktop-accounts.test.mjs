// node --test ui/desktop-accounts.test.mjs  — chay tren thu muc gia trong %TEMP%, khong dong toi app that.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDesktopVault } from './desktop-accounts.mjs';

const A = '11111111-1111-4111-8111-111111111111', OA = 'aaaaaaaa-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222', OB = 'bbbbbbbb-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333', OC = 'cccccccc-3333-4333-8333-333333333333';
const sid = (n) => `local_0000000${n}-0000-4000-8000-000000000000`;

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kc-test-'));
  const appDir = path.join(root, 'app');
  fs.mkdirSync(path.join(appDir, 'Network'), { recursive: true });
  const cfg = { locale: 'vi', lastKnownAccountUuid: A, lastActiveOrgUuid: OA, 'oauth:tokenCache': 'TOKEN-A', other: 1 };
  fs.writeFileSync(path.join(appDir, 'config.json'), JSON.stringify(cfg, null, '\t'));
  fs.writeFileSync(path.join(appDir, 'Network', 'Cookies'), 'COOKIES-A');
  const put = (acc, org, id, extra = {}, mtime) => {
    const d = path.join(appDir, 'claude-code-sessions', acc, org);
    fs.mkdirSync(d, { recursive: true });
    const f = path.join(d, id + '.json');
    fs.writeFileSync(f, JSON.stringify({ cliSessionId: id, title: id, ...extra }));
    if (mtime) fs.utimesSync(f, mtime / 1000, mtime / 1000);
  };
  const v = createDesktopVault({ appDir, vaultDir: path.join(root, 'vault'), sessionBackupDir: path.join(root, 'backups') });
  const cfgNow = () => JSON.parse(fs.readFileSync(path.join(appDir, 'config.json'), 'utf8'));
  const cookies = () => { try { return fs.readFileSync(path.join(appDir, 'Network', 'Cookies'), 'utf8'); } catch { return null; } };
  return { root, appDir, v, put, cfgNow, cookies };
}

test('luu A, them tai khoan moi B, roi chuyen qua lai giu dung dang nhap', () => {
  const t = setup();
  assert.deepEqual(t.v.save('a@x.vn'), { accountUuid: A, orgUuid: OA });
  t.v.clear();
  assert.equal(Object.keys(t.cfgNow()).some((k) => k.startsWith('oauth:')), false);
  assert.equal(t.cfgNow().lastKnownAccountUuid, undefined);
  assert.equal(t.cfgNow().other, 1, 'khoa khac giu nguyen');
  assert.equal(t.cookies(), null);
  assert.equal(t.v.save(), null, 'chua dang nhap thi khong luu de khong de ban tot');

  // app dang nhap B
  const cfg = t.cfgNow(); Object.assign(cfg, { lastKnownAccountUuid: B, lastActiveOrgUuid: OB, 'oauth:tokenCacheV2': 'TOKEN-B' });
  fs.writeFileSync(path.join(t.appDir, 'config.json'), JSON.stringify(cfg));
  fs.writeFileSync(path.join(t.appDir, 'Network', 'Cookies'), 'COOKIES-B');

  t.v.save();
  t.v.restore(A);
  let c = t.cfgNow();
  assert.equal(c['oauth:tokenCache'], 'TOKEN-A');
  assert.equal(c['oauth:tokenCacheV2'], undefined, 'khong lan token cua B');
  assert.equal(c.lastKnownAccountUuid, A); assert.equal(c.lastActiveOrgUuid, OA);
  assert.equal(t.cookies(), 'COOKIES-A');

  t.v.restore(B);
  c = t.cfgNow();
  assert.equal(c['oauth:tokenCacheV2'], 'TOKEN-B'); assert.equal(c['oauth:tokenCache'], undefined);
  assert.equal(t.cookies(), 'COOKIES-B');
  assert.deepEqual(t.v.list().map((x) => [x.accountUuid, x.label]).sort(), [[A, 'a@x.vn'], [B, null]]);
});

test('dong bo: moi phien ve 1 tai khoan, trung thi giu ban moi nhat, giu trang thai luu tru', () => {
  const t = setup();
  const now = Date.now();
  t.put(A, OA, sid(1));
  t.put(B, OB, sid(2), { isArchived: true, bridgeSessionIds: ['x'] });
  t.put(C, OC, sid(3), { title: 'cu' }, now - 60000);
  t.put(B, OB, sid(3), { title: 'moi' }, now);
  const dry = t.v.syncSessions(A, OA, { dryRun: true });
  assert.deepEqual({ ...dry, backup: undefined }, { total: 3, moved: 2, duplicatesRemoved: 1, backup: undefined });
  assert.ok(fs.existsSync(path.join(t.appDir, 'claude-code-sessions', B, OB, sid(2) + '.json')), 'chay thu khong dong gi');

  const r = t.v.syncSessions(A, OA);
  assert.ok(fs.existsSync(r.backup));
  const dir = path.join(t.appDir, 'claude-code-sessions', A, OA);
  assert.deepEqual(fs.readdirSync(dir).sort(), [sid(1), sid(2), sid(3)].map((s) => s + '.json'));
  const s2 = JSON.parse(fs.readFileSync(path.join(dir, sid(2) + '.json'), 'utf8'));
  assert.equal(s2.isArchived, true); assert.equal(s2.bridgeSessionIds, undefined);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, sid(3) + '.json'), 'utf8')).title, 'moi');
  assert.equal(fs.readdirSync(path.join(t.appDir, 'claude-code-sessions', C, OC)).length, 0);
  assert.equal(t.v.countElsewhere(A, OA), 0);
  assert.equal(t.v.syncSessions(A, OA).moved, 0, 'lan 2 khong con gi de dong');
});

test('lui lai dua dang nhap ve nhu truoc khi doi', () => {
  const t = setup();
  const bk = t.v.backupAuth();
  t.v.clear();
  t.v.rollback(bk);
  assert.equal(t.cfgNow()['oauth:tokenCache'], 'TOKEN-A');
  assert.equal(t.cookies(), 'COOKIES-A');
});

test('nap tai khoan chua luu thi bao loi, khong dong gi', () => {
  const t = setup();
  const before = fs.readFileSync(path.join(t.appDir, 'config.json'), 'utf8');
  assert.throws(() => t.v.restore(B));
  assert.equal(fs.readFileSync(path.join(t.appDir, 'config.json'), 'utf8'), before);
});
