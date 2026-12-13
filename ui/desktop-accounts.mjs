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

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOCAL_RE = /^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isAuthKey = (k) => k.startsWith('oauth:');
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
    return { account: acc, org, signedIn: Object.keys(cfg).some(isAuthKey) };
  }

  function list() {
    let names = [];
    try { names = fs.readdirSync(vaultDir).filter((n) => UUID_RE.test(n)); } catch { return []; }
    return names.map((n) => {
      const m = readJson(path.join(accDir(n), 'meta.json')) || {};
      return { accountUuid: n, orgUuid: UUID_RE.test(m.orgUuid || '') ? m.orgUuid : null,
        label: typeof m.label === 'string' ? m.label : null, savedAt: m.savedAt || null,
        complete: fs.existsSync(path.join(accDir(n), 'auth.json')) };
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

  // Luu dang nhap dang co vao kho cua tai khoan do. Khong co dang nhap (dang o man hinh login) thi bo qua,
  // de khong bao gio ghi de mot ban luu tot bang ban rong.
  function save(defaultLabel) {
    const { cfg } = readConfig();
    const acc = cfg.lastKnownAccountUuid;
    const keys = Object.fromEntries(Object.entries(cfg).filter(([k]) => isAuthKey(k)));
    if (!UUID_RE.test(acc || '') || !Object.keys(keys).length) return null;
    const dir = accDir(acc);
    fs.mkdirSync(dir, { recursive: true });
    const org = UUID_RE.test(cfg.lastActiveOrgUuid || '') ? cfg.lastActiveOrgUuid : null;
    writeAtomic(path.join(dir, 'auth.json'), JSON.stringify({ keys, lastActiveOrgUuid: org }), 0o600);
    for (const f of COOKIE_FILES) {
      const src = path.join(netDir, f);
      const dst = path.join(dir, f);
      if (fs.existsSync(src)) fs.copyFileSync(src, dst); else fs.rmSync(dst, { force: true });
    }
    const metaFile = path.join(dir, 'meta.json');
    const old = readJson(metaFile) || {};
    writeAtomic(metaFile, JSON.stringify({ accountUuid: acc, orgUuid: org, label: old.label || defaultLabel || null,
      savedAt: Date.now() }, null, 2));
    log('luu dang nhap app', acc.slice(0, 8));
    return { accountUuid: acc, orgUuid: org };
  }

  function restore(uuid) {
    const a = readJson(path.join(accDir(uuid), 'auth.json'));
    if (!a?.keys || !Object.keys(a.keys).length) throw new Error('Bản lưu của tài khoản này không đủ — chuyển sang nó bằng "Thêm tài khoản" rồi đăng nhập lại');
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

  // Don moi phien ve <acc>/<org>. Phien trung (co o nhieu noi) giu ban moi nhat.
  function syncSessions(acc, org, { dryRun = false } = {}) {
    if (!UUID_RE.test(acc || '') || !UUID_RE.test(org || '')) throw new Error('Chưa biết tài khoản / tổ chức đích để dồn phiên');
    const all = scanSessions();
    const plan = [];
    for (const [localId, copies] of all) {
      copies.sort((a, b) => b.mtime - a.mtime);
      const newest = copies[0];
      const atTarget = newest.acc === acc && newest.org === org;
      const stale = copies.slice(1);
      if (atTarget && !stale.length) continue;
      plan.push({ localId, newest, stale, atTarget });
    }
    const res = { total: all.size, moved: plan.filter((p) => !p.atTarget).length,
      duplicatesRemoved: plan.reduce((n, p) => n + p.stale.length, 0), backup: null };
    if (dryRun || !plan.length) return res;

    // Chep ca cay truoc khi dong (file nho), giu KEEP_SESSION_BACKUPS ban gan nhat.
    const bkRoot = path.join(sessionBackupDir, 'dong-bo-phien');
    const bk = path.join(bkRoot, stamp());
    fs.cpSync(sessionsRoot, bk, { recursive: true });
    prune(bkRoot, KEEP_SESSION_BACKUPS);
    res.backup = bk;

    const destDir = path.join(sessionsRoot, acc, org);
    fs.mkdirSync(destDir, { recursive: true });
    for (const p of plan) {
      const dest = path.join(destDir, `${p.localId}.json`);
      if (!p.atTarget) {
        const j = readJson(p.newest.file);
        if (!j) { log('bo qua phien doc loi', p.localId); continue; }
        writeAtomic(dest, JSON.stringify(sanitizeForAccount(j)));
        fs.rmSync(p.newest.file, { force: true });
      }
      for (const s of p.stale) if (path.resolve(s.file) !== path.resolve(dest)) fs.rmSync(s.file, { force: true });
    }
    log('dong bo phien app ->', acc.slice(0, 8), org.slice(0, 8), `chuyen ${res.moved}, bo trung ${res.duplicatesRemoved}`);
    return res;
  }

  return { current, list, setLabel, forget, backupAuth, rollback, save, restore, clear, syncSessions, countElsewhere, sessionsRoot };
}
