// node --test ui/usage.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHistory, summarize, usageAlerts, pickBest, FIVE_H, SEVEN_D } from './usage.mjs';

const OA = 'aaaaaaaa-1111-4111-8111-111111111111', OB = 'bbbbbbbb-2222-4222-8222-222222222222';
const H = 3600 * 1000;
const NOW = Date.UTC(2026, 11, 14, 8, 0);

test('parseHistory bo mau hong, sap theo thoi gian, kep 0..100', () => {
  const s = parseHistory({ samples: [
    { t: NOW - H, org: OA, u: { fh: 40, sd: 120 } },
    { t: NOW - 2 * H, org: OA, u: { fh: 10, sd: 20 } },
    { t: 'x', org: OA, u: { fh: 1 } },
    { t: NOW, org: 'khong-phai-uuid', u: { fh: 1 } },
    { t: NOW, org: OB, u: {} },
  ] });
  assert.deepEqual(s.map((x) => [x.t, x.fh, x.sd]), [[NOW - 2 * H, 10, 20], [NOW - H, 40, 100]]);
  assert.deepEqual(parseHistory(null), []);
});

test('summarize: so moi giu nguyen, khung 5 gio da qua thi uoc luong 0, biet moc reset muon nhat', () => {
  const sum = summarize(parseHistory({ samples: [
    { t: NOW - 30 * 60 * 1000, org: OA, u: { fh: 62, sd: 27 } },
    { t: NOW - 6 * H, org: OB, u: { fh: 100, sd: 62 } },
  ] }), NOW);
  assert.equal(sum[OA].fh, 62); assert.equal(sum[OA].stale, false);
  assert.equal(sum[OA].fhResetBy, NOW - 30 * 60 * 1000 + FIVE_H);
  assert.equal(sum[OB].fh, 0); assert.equal(sum[OB].fhRaw, 100); assert.equal(sum[OB].fhEstimated, true);
  assert.equal(sum[OB].sd, 62, 'khung 7 ngay chua qua thi giu');
  assert.equal(sum[OB].stale, true); assert.equal(sum[OB].fhResetBy, null);
  const old = summarize(parseHistory({ samples: [{ t: NOW - SEVEN_D - H, org: OA, u: { fh: 5, sd: 90 } }] }), NOW);
  assert.equal(old[OA].sd, 0); assert.equal(old[OA].sdEstimated, true); assert.deepEqual(old[OA].history, []);
});

test('usageAlerts: chi so moi, chi muc cao nhat, khong bao lai', () => {
  const sum = summarize(parseHistory({ samples: [
    { t: NOW - 5 * 60 * 1000, org: OA, u: { fh: 96, sd: 81 } },
    { t: NOW - 2 * H, org: OB, u: { fh: 100, sd: 10 } }, // so cu: khong bao
  ] }), NOW);
  const notified = new Set();
  const r = usageAlerts(sum, notified, NOW);
  assert.deepEqual(r.alerts.map((a) => [a.org, a.kind, a.level]).sort(), [[OA, 'fh', 95], [OA, 'sd', 80]]);
  r.keys.forEach((k) => notified.add(k));
  assert.equal(usageAlerts(sum, notified, NOW).alerts.length, 0);
});

test('pickBest: chon tai khoan con nhieu luot nhat, bo tai khoan het hoac chua co so', () => {
  const sum = summarize(parseHistory({ samples: [
    { t: NOW - H, org: OA, u: { fh: 100, sd: 50 } },
    { t: NOW - H, org: OB, u: { fh: 20, sd: 90 } },
  ] }), NOW);
  assert.equal(pickBest([{ name: 'a', org: OA }, { name: 'b', org: OB }, { name: 'c', org: null }], sum).name, 'b');
  assert.equal(pickBest([{ name: 'a', org: OA }], sum), null);
});
