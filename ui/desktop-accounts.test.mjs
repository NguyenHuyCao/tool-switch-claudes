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
  assert.deepEqual({ total: dry.total, moved: dry.moved, duplicatesRemoved: dry.duplicatesRemoved, backup: dry.backup },
    { total: 3, moved: 2, duplicatesRemoved: 1, backup: null });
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

// ---- cay phien: cha / con / tach nhanh phai di cung nhau ----
// R (goc) <- C1 (spawnedFrom R) <- G (spawnedFrom C1); F tach tu C1 (forkedFromSessionId); U khong lien quan.
const R = sid(1), C1 = sid(2), G = sid(3), F = sid(4), U = sid(5);
const sess = (t) => path.join(t.appDir, 'claude-code-sessions');
const filesAt = (t, acc, org) => { try { return fs.readdirSync(path.join(sess(t), acc, org)).filter((f) => f.startsWith('local_')).sort(); } catch { return []; } };
const backlogAt = (t, acc, org) => { try { return JSON.parse(fs.readFileSync(path.join(sess(t), acc, org, 'backlog', 'tasks.json'), 'utf8')).items.map((i) => i.id).sort(); } catch { return null; } };
function putTree(t, where = { R: [B, OB], C1: [B, OB], G: [B, OB], F: [B, OB], U: [B, OB] }) {
  t.put(...where.R, R, { title: 'goc' });
  t.put(...where.C1, C1, { title: 'con', spawnedFrom: { sessionId: R, taskId: 'task_1' } });
  t.put(...where.G, G, { title: 'chau', spawnedFrom: { sessionId: C1, taskId: 'task_2' }, isArchived: true });
  t.put(...where.F, F, { title: 'tach', forkedFromSessionId: C1 });
  t.put(...where.U, U, { title: 'rieng' });
}
function putSide(t, acc, org, { waiting = [], backlog = [] }) {
  const d = path.join(sess(t), acc, org);
  for (const id of waiting) {
    fs.mkdirSync(path.join(d, 'waiting-input'), { recursive: true });
    fs.writeFileSync(path.join(d, 'waiting-input', id + '.json'), JSON.stringify({ v: 1, sessionId: id, entries: [1] }));
  }
  if (backlog.length) {
    fs.mkdirSync(path.join(d, 'backlog'), { recursive: true });
    fs.writeFileSync(path.join(d, 'backlog', 'tasks.json'), JSON.stringify({ version: 1, items: backlog }));
  }
}

test('family: lay ca cay (cha, con, chau, nhanh tach) tu bat ky phien nao trong cay', () => {
  const t = setup();
  putTree(t);
  const ids = (x) => t.v.family(x).map((m) => m.localId).sort();
  assert.deepEqual(ids(G), [R, C1, G, F].sort(), 'tu chau');
  assert.deepEqual(ids(R), [R, C1, G, F].sort(), 'tu goc');
  assert.deepEqual(ids(U), [U], 'phien le chi co no');
  assert.equal(t.v.family(sid(9)), null);
});

test('chuyen phien cha thi ca cay + viec cho + trang thai cho di theo; phien khac o lai', () => {
  const t = setup();
  putTree(t);
  putSide(t, B, OB, { waiting: [G, U], backlog: [{ id: 'k1', originSessionId: C1 }, { id: 'k2', originSessionId: U }] });
  putSide(t, A, OA, { backlog: [{ id: 'k0', originSessionId: sid(8) }] });

  const dry = t.v.moveFamily(R, A, OA, { dryRun: true });
  assert.equal(dry.moved, 4); assert.equal(dry.backlog, 1); assert.equal(dry.waiting, 1);
  assert.deepEqual(filesAt(t, A, OA), [], 'chay thu khong dong gi');

  const r = t.v.moveFamily(R, A, OA);
  assert.ok(fs.existsSync(r.backup), 'co ban sao truoc khi chuyen');
  assert.deepEqual(filesAt(t, A, OA), [R, C1, G, F].map((s) => s + '.json').sort());
  assert.deepEqual(filesAt(t, B, OB), [U + '.json'], 'phien khong lien quan o lai');
  const g = JSON.parse(fs.readFileSync(path.join(sess(t), A, OA, G + '.json'), 'utf8'));
  assert.equal(g.isArchived, true, 'giu trang thai luu tru');
  assert.equal(g.spawnedFrom.sessionId, C1, 'giu lien ket cha');
  assert.ok(fs.existsSync(path.join(sess(t), A, OA, 'waiting-input', G + '.json')), 'trang thai cho di theo');
  assert.ok(!fs.existsSync(path.join(sess(t), B, OB, 'waiting-input', G + '.json')));
  assert.ok(fs.existsSync(path.join(sess(t), B, OB, 'waiting-input', U + '.json')), 'cua phien khac o lai');
  assert.deepEqual(backlogAt(t, A, OA), ['k0', 'k1'], 'viec cho cua cay gop vao, khong mat viec cu');
  assert.deepEqual(backlogAt(t, B, OB), ['k2']);
});

test('cay nam rai rac o nhieu tai khoan thi gom ve mot cho, khong de ban trung', () => {
  const t = setup();
  putTree(t, { R: [C, OC], C1: [A, OA], G: [B, OB], F: [B, OB], U: [C, OC] });
  t.put(B, OB, C1, { title: 'con-cu', spawnedFrom: { sessionId: R } }, Date.now() - 60000); // ban cu trung
  t.v.moveFamily(G, A, OA);
  assert.deepEqual(filesAt(t, A, OA), [R, C1, G, F].map((s) => s + '.json').sort());
  assert.deepEqual(filesAt(t, B, OB), []);
  assert.deepEqual(filesAt(t, C, OC), [U + '.json']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(sess(t), A, OA, C1 + '.json'), 'utf8')).title, 'con', 'giu ban moi nhat');
});

test('loi giua chung thi tra lai nguyen trang, khong mat phien nao', () => {
  const t = setup();
  putTree(t);
  putSide(t, B, OB, { backlog: [{ id: 'k1', originSessionId: C1 }] });
  putSide(t, A, OA, { backlog: [{ id: 'k0', originSessionId: sid(8) }] });
  const before = { b: filesAt(t, B, OB), a: filesAt(t, A, OA) };
  assert.throws(() => t.v.moveFamily(R, A, OA, { _beforeDelete: () => { throw new Error('mat dien'); } }), /mat dien/);
  assert.deepEqual(filesAt(t, B, OB), before.b, 'phien goc con nguyen');
  assert.deepEqual(filesAt(t, A, OA), before.a, 'dich khong bi them file do');
  assert.deepEqual(backlogAt(t, A, OA), ['k0']);
  assert.deepEqual(backlogAt(t, B, OB), ['k1']);
});

test('dong bo tai khoan cung mang theo viec cho va trang thai cho', () => {
  const t = setup();
  putTree(t);
  putSide(t, B, OB, { waiting: [U], backlog: [{ id: 'k2', originSessionId: U }, { id: 'k3', originSessionId: sid(8) }] });
  t.v.syncSessions(A, OA);
  assert.deepEqual(backlogAt(t, A, OA), ['k2', 'k3'], 'khi gom het thi gom ca viec cho mo coi');
  assert.ok(fs.existsSync(path.join(sess(t), A, OA, 'waiting-input', U + '.json')));
});

test('orgFor: to chuc ma app hien cho tai khoan do (app dang mo > ban luu > noi co nhieu phien)', () => {
  const t = setup();
  assert.equal(t.v.orgFor(A), OA, 'tai khoan app dang mo');
  t.put(B, OC, sid(6)); t.put(B, OB, sid(7)); t.put(B, OB, sid(8));
  assert.equal(t.v.orgFor(B), OB, 'chua luu: lay thu muc co nhieu phien nhat');
  const cfg = t.cfgNow(); Object.assign(cfg, { lastKnownAccountUuid: B, lastActiveOrgUuid: OC });
  fs.writeFileSync(path.join(t.appDir, 'config.json'), JSON.stringify(cfg));
  t.v.save();
  Object.assign(cfg, { lastKnownAccountUuid: A, lastActiveOrgUuid: OA });
  fs.writeFileSync(path.join(t.appDir, 'config.json'), JSON.stringify(cfg));
  assert.equal(t.v.orgFor(B), OC, 'da luu: theo ban luu');
  assert.equal(t.v.orgFor(sid(1)), null);
});

test('orgFor: tai khoan chua co phien nao thi dung to chuc cua ho so, chi khi app da co thu muc do', () => {
  const t = setup();
  assert.equal(t.v.orgFor(C, OC), null, 'app chua tung tao thu muc C/OC -> khong doan');
  fs.mkdirSync(path.join(sess(t), C, OB), { recursive: true });
  fs.mkdirSync(path.join(sess(t), C, OC), { recursive: true });
  assert.equal(t.v.orgFor(C, OC), OC);
  assert.equal(t.v.orgFor(C, 'khong-hop-le'), null);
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

test('Log out trong app (chi con oauth:everydayRevokeOwed): khong ghi de ban luu tot, danh dau can dang nhap lai', () => {
  const t = setup();
  t.v.save('a@x.vn');
  const good = fs.readFileSync(path.join(t.root, 'vault', A, 'auth.json'), 'utf8');
  // app Log out: xoa token, de lai dau "con no lenh huy"
  const cfg = t.cfgNow(); delete cfg['oauth:tokenCache']; cfg['oauth:everydayRevokeOwed'] = 'x';
  fs.writeFileSync(path.join(t.appDir, 'config.json'), JSON.stringify(cfg));
  assert.equal(t.v.current().signedIn, false);
  assert.equal(t.v.current().loggedOut, true);
  assert.equal(t.v.save(), null);
  assert.equal(fs.readFileSync(path.join(t.root, 'vault', A, 'auth.json'), 'utf8'), good, 'ban luu giu nguyen');
  const a = t.v.list().find((x) => x.accountUuid === A);
  assert.equal(a.complete, false); assert.equal(a.needsLogin, true); assert.equal(a.label, 'a@x.vn');
  // dang nhap lai A -> tu luu, het "can dang nhap lai"
  delete cfg['oauth:everydayRevokeOwed']; cfg['oauth:tokenCache'] = 'TOKEN-A2';
  fs.writeFileSync(path.join(t.appDir, 'config.json'), JSON.stringify(cfg));
  assert.ok(t.v.autoSave());
  const a2 = t.v.list().find((x) => x.accountUuid === A);
  assert.equal(a2.complete, true); assert.equal(a2.needsLogin, false); assert.equal(a2.label, 'a@x.vn');
});

test('ban luu chi co khoa rong (tu ban cu) bi coi la can dang nhap lai va restore tu choi', () => {
  const t = setup();
  fs.mkdirSync(path.join(t.root, 'vault', B), { recursive: true });
  fs.writeFileSync(path.join(t.root, 'vault', B, 'auth.json'), JSON.stringify({ keys: { 'oauth:everydayRevokeOwed': 'x' }, lastActiveOrgUuid: OB }));
  fs.writeFileSync(path.join(t.root, 'vault', B, 'meta.json'), JSON.stringify({ accountUuid: B, orgUuid: OB }));
  assert.equal(t.v.list().find((x) => x.accountUuid === B).complete, false);
  assert.throws(() => t.v.restore(B), /đăng nhập lại/);
  assert.equal(t.cfgNow()['oauth:tokenCache'], 'TOKEN-A', 'khong dong vao dang nhap hien tai');
});

test('autoSave: luu khi token doi, khong ghi lai khi khong doi, chiu duoc Cookies bi khoa', () => {
  const t = setup();
  assert.ok(t.v.autoSave('a@x.vn'), 'lan dau thi luu');
  const metaFile = path.join(t.root, 'vault', A, 'meta.json');
  const before = fs.readFileSync(metaFile, 'utf8');
  assert.equal(t.v.autoSave(), null, 'khong doi gi thi khong ghi');
  assert.equal(fs.readFileSync(metaFile, 'utf8'), before);
  // app lam moi token; Cookies dang bi khoa (gia lap: Cookies la thu muc -> chep loi)
  const cfg = t.cfgNow(); cfg['oauth:tokenCache'] = 'TOKEN-A-moi';
  fs.writeFileSync(path.join(t.appDir, 'config.json'), JSON.stringify(cfg));
  fs.rmSync(path.join(t.appDir, 'Network', 'Cookies')); fs.mkdirSync(path.join(t.appDir, 'Network', 'Cookies'));
  assert.ok(t.v.autoSave());
  const saved = JSON.parse(fs.readFileSync(path.join(t.root, 'vault', A, 'auth.json'), 'utf8'));
  assert.equal(saved.keys['oauth:tokenCache'], 'TOKEN-A-moi');
  assert.equal(fs.readFileSync(path.join(t.root, 'vault', A, 'Cookies'), 'utf8'), 'COOKIES-A', 'giu ban cookie cu');
});

test('autoSave: danh dau firstSave khi dang nhap tai khoan moi / dang nhap lai, de server tu dong bo phien', () => {
  const t = setup();
  t.put(B, OB, sid(1)); // phien cu nam o tai khoan B
  const r1 = t.v.autoSave('a@x.vn');
  assert.equal(r1.firstSave, true, 'lan dau luu A = vua dang nhap moi');
  assert.equal(t.v.countElsewhere(r1.accountUuid, r1.orgUuid), 1, 'co 1 phien can don ve A');
  // token lam moi binh thuong -> khong phai dang nhap moi
  const cfg = t.cfgNow(); cfg['oauth:tokenCache'] = 'TOKEN-A-2';
  fs.writeFileSync(path.join(t.appDir, 'config.json'), JSON.stringify(cfg));
  assert.equal(t.v.autoSave().firstSave, false);
  // Log out roi dang nhap lai -> lai la firstSave
  const out = t.cfgNow(); delete out['oauth:tokenCache']; out['oauth:everydayRevokeOwed'] = 'x';
  fs.writeFileSync(path.join(t.appDir, 'config.json'), JSON.stringify(out));
  assert.equal(t.v.autoSave(), null);
  const back = t.cfgNow(); delete back['oauth:everydayRevokeOwed']; back['oauth:tokenCache'] = 'TOKEN-A-3';
  fs.writeFileSync(path.join(t.appDir, 'config.json'), JSON.stringify(back));
  assert.equal(t.v.autoSave().firstSave, true);
  // dong bo xong thi khong con phien o noi khac
  t.v.syncSessions(A, OA);
  assert.equal(t.v.countElsewhere(A, OA), 0);
});
