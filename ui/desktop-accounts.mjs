// Luu / doi tai khoan dang nhap cua app Claude desktop va dong bo danh sach phien giua cac tai khoan.
//
// App luu dang nhap o 2 cho (deu da ma hoa bang khoa rieng cua may - DPAPI, chi giai ma duoc tren may nay):
//   - config.json: cac khoa "oauth:*"  (+ lastKnownAccountUuid, lastActiveOrgUuid = tai khoan / to chuc dang mo)
//   - Network/Cookies: phien dang nhap claude.ai
// Doi tai khoan = (app DA TAT) luu 2 thu do vao kho cua tai khoan hien tai, nap ban cua tai khoan dich.
// Tool chi chep nguyen khoi, KHONG doc / giai ma / in gia tri token.
//
// Danh sach phien cua app nam o claude-code-sessions/<tai khoan>/<to chuc>/local_<id>.json va app chi hien
// phien cua tai khoan + to chuc dang mo. "Dong bo" = don moi file mo ta phien ve thu muc cua tai khoan dang mo
// (noi dung hoi thoai o ~/.claude/projects, dung chung, khong dong toi).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOCAL_RE = /^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isAuthKey = (k) => k.startsWith('oauth:');
// Chi 2 khoa nay la token that. Bam "Log out" trong app thi app xoa chung va de lai 'oauth:everydayRevokeOwed'
// (token da bi huy o may chu) -> mot ban luu chi co khoa do la ban rong, nap vao app se hien man hinh dang nhap.
export const TOKEN_KEYS = ['oauth:tokenCache', 'oauth:tokenCacheV2'];
export const hasTokens = (obj) => !!obj && TOKEN_KEYS.some((k) => typeof obj[k] === 'string' && obj[k].length > 0);
const tokenHash = (keys) => crypto.createHash('sha256').update(JSON.stringify(TOKEN_KEYS.map((k) => keys[k] || ''))).digest('hex').slice(0, 16);
const COOKIE_FILES = ['Cookies', 'Cookies-journal'];
const KEEP_AUTH_BACKUPS = 5;
const KEEP_SESSION_BACKUPS = 20;

function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
function writeAtomic(file, text, mode) {
  const tmp = file + '.kc-tmp';
  fs.writeFileSync(tmp, text, mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

function prune(dir, keep) {
  let names = [];
  try { names = fs.readdirSync(dir).sort(); } catch { return; }
  for (const n of names.slice(0, Math.max(0, names.length - keep))) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
}

// Bo truong gan voi tai khoan cu (Remote Control, connector cua to chuc cu). Giu nguyen trang thai luu tru.
export function sanitizeForAccount(j, { unarchive = false } = {}) {
  delete j.bridgeSessionIds;
  delete j.remoteMcpServersConfig;
  j.remoteControlUserEnabled = false;
  j.remoteControlAutoEligible = false;
  if (unarchive) j.isArchived = false;
  return j;
}

export function createDesktopVault({ appDir, vaultDir, sessionBackupDir, log = () => {} }) {
  const configFile = path.join(appDir, 'config.json');
  const netDir = path.join(appDir, 'Network');
  const sessionsRoot = path.join(appDir, 'claude-code-sessions');
  const accDir = (uuid) => path.join(vaultDir, uuid);

  function readConfig() {
    const raw = fs.readFileSync(configFile, 'utf8');
    return { raw, cfg: JSON.parse(raw) };
  }
  function writeConfig(cfg, raw) {
    const indent = /\n\t"/.test(raw) ? '\t' : (/\n {2}"/.test(raw) ? 2 : undefined);
    writeAtomic(configFile, JSON.stringify(cfg, null, indent));
  }

  // Tai khoan app dang mo (doc duoc ca khi app dang chay).
  function current() {
    const cfg = readJson(configFile) || {};
    const acc = UUID_RE.test(cfg.lastKnownAccountUuid || '') ? cfg.lastKnownAccountUuid : null;
    const org = UUID_RE.test(cfg.lastActiveOrgUuid || '') ? cfg.lastActiveOrgUuid : null;
    const signedIn = hasTokens(cfg);
    return { account: acc, org, signedIn, loggedOut: !signedIn && Object.keys(cfg).some(isAuthKey) };
  }

  function list() {
    let names = [];
    try { names = fs.readdirSync(vaultDir).filter((n) => UUID_RE.test(n)); } catch { return []; }
    return names.map((n) => {
      const m = readJson(path.join(accDir(n), 'meta.json')) || {};
      const a = readJson(path.join(accDir(n), 'auth.json'));
      const needsLogin = !hasTokens(a?.keys) || !!m.needsLogin;
      return { accountUuid: n, orgUuid: UUID_RE.test(m.orgUuid || '') ? m.orgUuid : null,
        label: typeof m.label === 'string' ? m.label : null, savedAt: m.savedAt || null,
        complete: !needsLogin, needsLogin, needsLoginAt: m.needsLoginAt || null };
    }).sort((a, b) => (a.label || a.accountUuid).localeCompare(b.label || b.accountUuid));
  }

  function setLabel(uuid, label) {
    if (!UUID_RE.test(uuid) || !fs.existsSync(accDir(uuid))) throw new Error('Không có tài khoản đã lưu này');
    const f = path.join(accDir(uuid), 'meta.json');
    const m = readJson(f) || { accountUuid: uuid };
    m.label = String(label || '').trim().slice(0, 80) || null;
    writeAtomic(f, JSON.stringify(m, null, 2));
  }

  function forget(uuid) {
    if (!UUID_RE.test(uuid)) throw new Error('Mã tài khoản không hợp lệ');
    fs.rmSync(accDir(uuid), { recursive: true, force: true });
    log('quen tai khoan app', uuid.slice(0, 8));
  }

  // --- cac buoc duoi day CHI chay khi app da tat (Cookies bi app khoa khi dang chay) ---

  // Ban sao an toan truoc moi lan doi, de lui lai neu buoc nao loi.
  function backupAuth() {
    const dir = path.join(vaultDir, '_truoc-khi-doi', stamp());
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(configFile, path.join(dir, 'config.json'));
    for (const f of COOKIE_FILES) {
      const src = path.join(netDir, f);
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, f));
    }
    prune(path.dirname(dir), KEEP_AUTH_BACKUPS);
    return dir;
  }

  function rollback(dir) {
    fs.copyFileSync(path.join(dir, 'config.json'), configFile);
    for (const f of COOKIE_FILES) {
      const src = path.join(dir, f);
      const dst = path.join(netDir, f);
      if (fs.existsSync(src)) fs.copyFileSync(src, dst); else fs.rmSync(dst, { force: true });
    }
    log('lui lai dang nhap app tu', path.basename(dir));
  }

  function writeMeta(acc, patch) {
    const metaFile = path.join(accDir(acc), 'meta.json');
    const old = readJson(metaFile) || {};
    const { defaultLabel, ...rest } = patch;
    const m = { ...old, accountUuid: acc, ...rest };
    m.label = old.label || defaultLabel || null;
    if (!m.needsLogin) { delete m.needsLogin; delete m.needsLoginAt; }
    fs.mkdirSync(accDir(acc), { recursive: true });
    writeAtomic(metaFile, JSON.stringify(m, null, 2));
  }

  // App da "Log out" tai khoan nay (token bi huy o may chu): ban luu cu cung khong dung duoc nua.
  function markLoggedOut(acc) {
    if (!UUID_RE.test(acc || '') || !fs.existsSync(accDir(acc))) return;
    if ((readJson(path.join(accDir(acc), 'meta.json')) || {}).needsLogin) return;
    writeMeta(acc, { needsLogin: true, needsLoginAt: Date.now() });
    log('tai khoan app da bi Log out trong app, can dang nhap lai', acc.slice(0, 8));
  }

  // Luu dang nhap dang co vao kho cua tai khoan do. Chi luu khi co token that: dang o man hinh dang nhap, hoac
  // app vua "Log out" (chi con oauth:everydayRevokeOwed) thi KHONG ghi de ban luu - chi danh dau can dang nhap lai.
  // live = app dang chay: Cookies bi app khoa, chep duoc thi chep, khong thi giu ban cookie cu.
  function save(defaultLabel, { live = false } = {}) {
    const { cfg } = readConfig();
    const acc = cfg.lastKnownAccountUuid;
    if (!UUID_RE.test(acc || '')) return null;
    if (!hasTokens(cfg)) { if (Object.keys(cfg).some(isAuthKey)) markLoggedOut(acc); return null; }
    const keys = Object.fromEntries(Object.entries(cfg).filter(([k]) => isAuthKey(k)));
    const dir = accDir(acc);
    fs.mkdirSync(dir, { recursive: true });
    const org = UUID_RE.test(cfg.lastActiveOrgUuid || '') ? cfg.lastActiveOrgUuid : null;
    writeAtomic(path.join(dir, 'auth.json'), JSON.stringify({ keys, lastActiveOrgUuid: org }), 0o600);
    let cookies = true;
    for (const f of COOKIE_FILES) {
      const src = path.join(netDir, f);
      const dst = path.join(dir, f);
      try { if (fs.existsSync(src)) fs.copyFileSync(src, dst); else if (!live) fs.rmSync(dst, { force: true }); }
      catch (e) { if (!live) throw e; cookies = false; }
    }
    writeMeta(acc, { orgUuid: org, defaultLabel, savedAt: Date.now(), tokenHash: tokenHash(keys), needsLogin: false,
      ...(cookies ? { cookiesAt: Date.now() } : {}) });
    log(live ? 'tu luu dang nhap app (app dang chay)' : 'luu dang nhap app', acc.slice(0, 8));
    return { accountUuid: acc, orgUuid: org };
  }

  // Goi dinh ky khi app dang chay: token doi (app tu lam moi, hoac vua dang nhap tai khoan moi) thi luu ngay,
  // de ban luu luon la ban moi nhat. Khong doi gi thi khong ghi.
  function autoSave(defaultLabel) {
    const cfg = readJson(configFile);
    const acc = cfg?.lastKnownAccountUuid;
    if (!UUID_RE.test(acc || '')) return null;
    if (!hasTokens(cfg)) { if (Object.keys(cfg).some(isAuthKey)) markLoggedOut(acc); return null; }
    const m = readJson(path.join(accDir(acc), 'meta.json')) || {};
    const a = readJson(path.join(accDir(acc), 'auth.json'));
    const org = UUID_RE.test(cfg.lastActiveOrgUuid || '') ? cfg.lastActiveOrgUuid : null;
    const keys = Object.fromEntries(Object.entries(cfg).filter(([k]) => isAuthKey(k)));
    if (hasTokens(a?.keys) && !m.needsLogin && m.tokenHash === tokenHash(keys) && (m.orgUuid || null) === org) return null;
    // firstSave = tai khoan chua tung co ban luu dung duoc (vua dang nhap moi, hoac dang nhap lai sau Log out):
    // luc do phien cua app thuong con nam o tai khoan cu -> server tu dong bo.
    const firstSave = !hasTokens(a?.keys) || !!m.needsLogin;
    const r = save(defaultLabel, { live: true });
    return r && { ...r, firstSave };
  }

  function restore(uuid) {
    const a = readJson(path.join(accDir(uuid), 'auth.json'));
    if (!hasTokens(a?.keys)) throw new Error('Bản lưu của tài khoản này không còn token đăng nhập — cần đăng nhập lại');
    const { raw, cfg } = readConfig();
    for (const k of Object.keys(cfg)) if (isAuthKey(k)) delete cfg[k];
    Object.assign(cfg, a.keys);
    cfg.lastKnownAccountUuid = uuid;
    if (a.lastActiveOrgUuid) cfg.lastActiveOrgUuid = a.lastActiveOrgUuid; else delete cfg.lastActiveOrgUuid;
    writeConfig(cfg, raw);
    fs.mkdirSync(netDir, { recursive: true });
    for (const f of COOKIE_FILES) {
      const src = path.join(accDir(uuid), f);
      const dst = path.join(netDir, f);
      if (fs.existsSync(src)) fs.copyFileSync(src, dst); else fs.rmSync(dst, { force: true });
    }
    log('nap dang nhap app', uuid.slice(0, 8));
    return { accountUuid: uuid, orgUuid: a.lastActiveOrgUuid || null };
  }

  // Dang xuat "sach" de app hien man hinh dang nhap cho tai khoan moi.
  function clear() {
    const { raw, cfg } = readConfig();
    for (const k of Object.keys(cfg)) if (isAuthKey(k)) delete cfg[k];
    delete cfg.lastKnownAccountUuid;
    delete cfg.lastActiveOrgUuid;
    writeConfig(cfg, raw);
    for (const f of COOKIE_FILES) fs.rmSync(path.join(netDir, f), { force: true });
    log('xoa dang nhap app (cho tai khoan moi)');
  }

  // Moi file mo ta phien: localId -> ban moi nhat.
  function scanSessions() {
    const out = new Map();
    let accs = [];
    try { accs = fs.readdirSync(sessionsRoot).filter((a) => UUID_RE.test(a)); } catch { return out; }
    for (const acc of accs) {
      let orgs = [];
      try { orgs = fs.readdirSync(path.join(sessionsRoot, acc)).filter((o) => UUID_RE.test(o)); } catch { continue; }
      for (const org of orgs) {
        const dir = path.join(sessionsRoot, acc, org);
        let files = [];
        try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && LOCAL_RE.test(f.slice(0, -5))); } catch { continue; }
        for (const f of files) {
          const file = path.join(dir, f);
          const localId = f.slice(0, -5);
          const mtime = fs.statSync(file).mtimeMs;
          const list = out.get(localId) || [];
          list.push({ file, acc, org, mtime });
          out.set(localId, list);
        }
      }
    }
    return out;
  }

  function countElsewhere(acc, org) {
    if (!acc || !org) return null;
    let n = 0;
    for (const copies of scanSessions().values()) if (!copies.some((c) => c.acc === acc && c.org === org)) n++;
    return n;
  }

  // Moi thu muc <tai khoan>/<to chuc> dang co.
  function placeDirs() {
    const out = [];
    let accs = [];
    try { accs = fs.readdirSync(sessionsRoot).filter((a) => UUID_RE.test(a)); } catch { return out; }
    for (const acc of accs) {
      let orgs = [];
      try { orgs = fs.readdirSync(path.join(sessionsRoot, acc)).filter((o) => UUID_RE.test(o)); } catch { continue; }
      for (const org of orgs) out.push({ acc, org, dir: path.join(sessionsRoot, acc, org) });
    }
    return out;
  }

  const newestOf = (copies) => [...copies].sort((a, b) => b.mtime - a.mtime)[0];
  const parentsOf = (j) => [j?.spawnedFrom?.sessionId, j?.forkedFromSessionId].filter((p) => LOCAL_RE.test(p || ''));

  // Ca cay cua mot phien: moi phien noi voi no qua quan he cha-con (spawnedFrom) hoac tach nhanh (forkedFromSessionId),
  // ca chieu len lan chieu xuong. App long phien con duoi phien cha, nen ca cay phai o cung mot tai khoan.
  function family(localId) {
    const all = scanSessions();
    if (!all.has(localId)) return null;
    const meta = new Map();
    const adj = new Map();
    const link = (a, b) => {
      if (!all.has(a) || !all.has(b)) return; // cha da bi xoa: bo qua, khong lam hong cay
      if (!adj.has(a)) adj.set(a, new Set());
      if (!adj.has(b)) adj.set(b, new Set());
      adj.get(a).add(b); adj.get(b).add(a);
    };
    for (const [id, copies] of all) {
      const n = newestOf(copies);
      const j = readJson(n.file) || {};
      meta.set(id, { localId: id, title: typeof j.title === 'string' ? j.title : null,
        cliSessionId: typeof j.cliSessionId === 'string' ? j.cliSessionId : null, acc: n.acc, org: n.org,
        parent: parentsOf(j)[0] || null });
      for (const p of parentsOf(j)) link(id, p);
    }
    const seen = new Set([localId]);
    const queue = [localId];
    while (queue.length) for (const nb of adj.get(queue.shift()) || []) if (!seen.has(nb)) { seen.add(nb); queue.push(nb); }
    return [...seen].map((id) => meta.get(id));
  }

  // To chuc ma app se hien cho tai khoan nay: app dang mo bang no > ban luu cua no > thu muc co nhieu phien nhat
  // > to chuc cua ho so terminal (hint), chi khi app da tung tao dung thu muc <acc>/<hint> (khong doan bua).
  function orgFor(acc, hint = null) {
    if (!UUID_RE.test(acc || '')) return null;
    const cur = current();
    if (cur.account === acc && cur.org) return cur.org;
    const m = readJson(path.join(accDir(acc), 'meta.json'));
    if (UUID_RE.test(m?.orgUuid || '')) return m.orgUuid;
    let best = null;
    for (const p of placeDirs().filter((x) => x.acc === acc)) {
      let n = 0;
      try { n = fs.readdirSync(p.dir).filter((f) => f.endsWith('.json') && LOCAL_RE.test(f.slice(0, -5))).length; } catch { /* trong */ }
      if (n && (!best || n > best.n)) best = { org: p.org, n };
    }
    if (best) return best.org;
    if (UUID_RE.test(hint || '') && fs.existsSync(path.join(sessionsRoot, acc, hint))) return hint;
    return null;
  }

  // Chuyen mot nhom phien ve <acc>/<org>, kem file di theo phien:
  //   waiting-input/<localId>.json (tin nhan dang cho gui) va cac muc backlog/tasks.json co originSessionId thuoc nhom.
  // Lam theo kieu giao dich: ghi het o dich + kiem tra, roi moi xoa nguon; loi o buoc nao thi tra lai nhu cu.
  // allBacklog: gom ca viec cho khong thuoc phien nao (dung khi dong bo ca tai khoan).
  function moveSessions(ids, acc, org, { dryRun = false, allBacklog = false, backupName = 'chuyen-phien', _beforeDelete } = {}) {
    if (!UUID_RE.test(acc || '') || !UUID_RE.test(org || '')) throw new Error('Chưa biết tài khoản / tổ chức đích để chuyển phiên');
    const all = scanSessions();
    const set = new Set(ids.filter((id) => all.has(id)));
    const destDir = path.join(sessionsRoot, acc, org);
    const same = (a, b) => path.resolve(a) === path.resolve(b);

    const plan = [];
    for (const id of set) {
      const copies = [...all.get(id)].sort((a, b) => b.mtime - a.mtime);
      const newest = copies[0];
      const atTarget = newest.acc === acc && newest.org === org;
      const stale = copies.slice(1);
      if (atTarget && !stale.length) continue;
      plan.push({ id, newest, stale, atTarget, dest: path.join(destDir, `${id}.json`) });
    }

    const others = placeDirs().filter((p) => !(p.acc === acc && p.org === org));
    const waiting = new Map(); // localId -> [file...] (moi ban o noi khac)
    for (const p of others) for (const id of set) {
      const f = path.join(p.dir, 'waiting-input', `${id}.json`);
      if (fs.existsSync(f)) waiting.set(id, [...(waiting.get(id) || []), f]);
    }
    const backlogSrc = []; // { file, doc, take: [...], keep: [...] }
    for (const p of others) {
      const file = path.join(p.dir, 'backlog', 'tasks.json');
      const doc = readJson(file);
      if (!doc || !Array.isArray(doc.items)) continue;
      const take = doc.items.filter((it) => allBacklog || set.has(it?.originSessionId));
      if (take.length) backlogSrc.push({ file, doc, take, keep: doc.items.filter((it) => !take.includes(it)) });
    }

    const res = { ids: [...set], total: set.size, moved: plan.filter((p) => !p.atTarget).length,
      duplicatesRemoved: plan.reduce((n, p) => n + p.stale.length, 0), waiting: waiting.size,
      backlog: backlogSrc.reduce((n, b) => n + b.take.length, 0), backup: null };
    if (dryRun || (!plan.length && !waiting.size && !backlogSrc.length)) return res;

    // Ban sao ca cay (file nho) truoc khi dong, giu KEEP_SESSION_BACKUPS ban gan nhat.
    const bkRoot = path.join(sessionBackupDir, backupName);
    const bk = path.join(bkRoot, stamp());
    fs.cpSync(sessionsRoot, bk, { recursive: true });
    prune(bkRoot, KEEP_SESSION_BACKUPS);
    res.backup = bk;

    // --- buoc 1: ghi o dich (va sua backlog nguon), nho noi dung cu de lui lai ---
    const undo = [];
    const put = (file, text) => {
      undo.push({ file, prev: fs.existsSync(file) ? fs.readFileSync(file) : null });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      writeAtomic(file, text);
    };
    try {
      for (const p of plan) {
        if (p.atTarget) continue;
        const j = readJson(p.newest.file);
        if (!j) throw new Error(`Không đọc được file mô tả phiên ${p.id}`);
        put(p.dest, JSON.stringify(sanitizeForAccount(j)));
      }
      for (const [id, files] of waiting) {
        const dest = path.join(destDir, 'waiting-input', `${id}.json`);
        if (fs.existsSync(dest)) continue; // dich da co ban dang cho: giu ban cua dich
        const newest = [...files].sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
        put(dest, fs.readFileSync(newest, 'utf8'));
      }
      if (backlogSrc.length) {
        const destFile = path.join(destDir, 'backlog', 'tasks.json');
        const destDoc = readJson(destFile);
        const merged = destDoc && Array.isArray(destDoc.items) ? destDoc : { version: backlogSrc[0].doc.version ?? 1, items: [] };
        const have = new Set(merged.items.map((it) => it?.id));
        for (const b of backlogSrc) for (const it of b.take) if (!have.has(it?.id)) { merged.items.push(it); have.add(it?.id); }
        put(destFile, JSON.stringify(merged));
        for (const b of backlogSrc) put(b.file, JSON.stringify({ ...b.doc, items: b.keep }));
      }
      // Kiem tra: moi phien o dich doc duoc va dung la phien do.
      for (const p of plan) {
        if (p.atTarget) continue;
        const a = readJson(p.dest), src = readJson(p.newest.file);
        if (!a || a.cliSessionId !== src?.cliSessionId) throw new Error(`Kiểm tra sau khi ghi không khớp: ${p.id}`);
      }
      if (_beforeDelete) _beforeDelete();
    } catch (e) {
      for (const u of undo.reverse()) {
        try { if (u.prev === null) fs.rmSync(u.file, { force: true }); else writeAtomic(u.file, u.prev); }
        catch (e2) { log('lui lai loi', u.file, e2); }
      }
      log('chuyen phien loi, da tra lai nhu cu', e);
      throw e;
    }

    // --- buoc 2: chi khi moi thu o dich da dung moi xoa ban o noi khac ---
    for (const p of plan) {
      if (!p.atTarget) fs.rmSync(p.newest.file, { force: true });
      for (const s of p.stale) if (!same(s.file, p.dest)) fs.rmSync(s.file, { force: true });
    }
    for (const files of waiting.values()) for (const f of files) fs.rmSync(f, { force: true });
    log('chuyen phien app ->', acc.slice(0, 8), org.slice(0, 8),
      `${res.moved} phien, bo trung ${res.duplicatesRemoved}, cho ${res.waiting}, viec cho ${res.backlog}`);
    return res;
  }

  // Chuyen ca cay cua mot phien.
  function moveFamily(localId, acc, org, opts = {}) {
    const fam = family(localId);
    if (!fam) throw new Error('Không thấy phiên này trong app');
    return { ...moveSessions(fam.map((m) => m.localId), acc, org, opts), family: fam };
  }

  // Don moi phien (va viec cho, tin nhan dang cho) ve <acc>/<org>. Phien trung giu ban moi nhat.
  function syncSessions(acc, org, { dryRun = false } = {}) {
    return moveSessions([...scanSessions().keys()], acc, org, { dryRun, allBacklog: true, backupName: 'dong-bo-phien' });
  }

  return { current, list, setLabel, forget, backupAuth, rollback, save, autoSave, markLoggedOut, restore, clear, syncSessions, countElsewhere,
    family, orgFor, moveSessions, moveFamily, sessionsRoot };
}
