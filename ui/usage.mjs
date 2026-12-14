// Han muc dung cua tung tai khoan, doc tu file app desktop tu ghi: plan-usage-history.json
//   { version, samples: [{ t, org, u: { fh: % khung 5 gio, sd: % khung 7 ngay } }] }
// App chi ghi so cho tai khoan DANG MO (khoang 2 gio mot lan), nen so cua tai khoan khac cu dan: tu uoc luong
// khung 5 gio da qua thi coi nhu ve 0. Chi doc file tren may - khong goi mang, khong dung token dang nhap, khong ton luot.
const H = 3600 * 1000;
export const FIVE_H = 5 * H;
export const SEVEN_D = 7 * 24 * H;
export const STALE_MS = 3 * H;        // so cu hon muc nay: ghi "so cu"
export const ALERT_FRESH_MS = 30 * 60 * 1000;
export const LEVELS = [100, 95, 80];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const pct = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : null);

// Mau hop le, sap theo thoi gian.
export function parseHistory(doc) {
  const out = [];
  for (const s of Array.isArray(doc?.samples) ? doc.samples : []) {
    if (!Number.isFinite(s?.t) || !UUID_RE.test(s?.org || '')) continue;
    const fh = pct(s.u?.fh), sd = pct(s.u?.sd);
    if (fh == null && sd == null) continue;
    out.push({ t: s.t, org: s.org, fh, sd });
  }
  return out.sort((a, b) => a.t - b.t);
}

// org -> so moi nhat + uoc luong hien tai + lich su 7 ngay (cho bieu do nho).
//   fh / sd       : % uoc luong luc nay (khung da qua thi ve 0)
//   fhRaw / sdRaw : % app ghi lan cuoi
//   fhResetBy     : khung 5 gio chac chan reset truoc moc nay (mau ghi luc t thi khung bat dau truoc t)
export function summarize(samples, now = Date.now()) {
  const by = new Map();
  for (const s of samples) {
    if (!by.has(s.org)) by.set(s.org, []);
    by.get(s.org).push(s);
  }
  const out = {};
  for (const [org, list] of by) {
    const last = list[list.length - 1];
    const age = Math.max(0, now - last.t);
    const fhGone = age >= FIVE_H, sdGone = age >= SEVEN_D;
    out[org] = {
      t: last.t, age, stale: age >= STALE_MS,
      fhRaw: last.fh, sdRaw: last.sd,
      fh: last.fh == null ? null : (fhGone ? 0 : last.fh),
      sd: last.sd == null ? null : (sdGone ? 0 : last.sd),
      fhEstimated: fhGone && !!last.fh, sdEstimated: sdGone && !!last.sd,
      fhResetBy: !fhGone && last.fh ? last.t + FIVE_H : null,
      history: list.filter((s) => now - s.t <= SEVEN_D).slice(-200).map((s) => [s.t, s.fh, s.sd]),
    };
  }
  return out;
}

// Canh bao som khi mot tai khoan vuot 80% / 95% / het (chi voi so moi ghi, moi muc bao 1 lan trong 1 khung).
export function usageAlerts(sum, notified, now = Date.now()) {
  const out = [];
  for (const [org, u] of Object.entries(sum)) {
    if (now - u.t > ALERT_FRESH_MS) continue;
    for (const kind of ['fh', 'sd']) {
      const v = u[kind + 'Raw'];
      const level = LEVELS.find((l) => v != null && v >= l);
      if (!level) continue;
      const bucket = Math.floor(u.t / (kind === 'fh' ? FIVE_H : SEVEN_D));
      const key = `usage:${org}:${kind}:${level}:${bucket}`;
      if (!notified.has(key)) out.push({ key, org, kind, level, value: v, resetBy: kind === 'fh' ? u.fhResetBy : null });
    }
  }
  // Moi tai khoan chi giu muc cao nhat cua moi khung de khong bao don dap.
  const best = new Map();
  for (const a of out) {
    const k = a.org + a.kind;
    if (!best.has(k) || best.get(k).level < a.level) best.set(k, a);
  }
  return { alerts: [...best.values()], keys: out.map((a) => a.key) };
}

// Tai khoan con nhieu luot nhat trong danh sach ung vien [{ org, ...}] (bo qua ung vien chua co so).
export function pickBest(cands, sum) {
  return cands
    .map((c) => ({ ...c, u: sum[c.org] }))
    .filter((c) => c.u && c.u.fh != null && c.u.fh < 100 && (c.u.sd == null || c.u.sd < 100))
    .sort((a, b) => a.u.fh - b.u.fh || (a.u.sd ?? 0) - (b.u.sd ?? 0))[0] || null;
}
