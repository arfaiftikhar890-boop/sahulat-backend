// Integration tests against an in-memory MongoDB replica set (replica set = transactions work).
// Run: npm test   (the first run downloads a MongoDB binary, so it needs internet once)
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_jwt_secret_test_jwt_secret_123456';
process.env.CSRF_SECRET = 'test_csrf_secret_123456';
process.env.ADMIN_INVITE_CODE = 'let-me-in-123';
process.env.WELCOME_BONUS = '5000';
process.env.MONGODB_URI = 'mongodb://placeholder';

let app, M, repl;
const PW = 'Passw0rd!x';
const tomorrow = (n = 1) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

async function login(email, password = PW) {
  const agent = request.agent(app);
  const r = await agent.post('/api/auth/login').send({ email, password });
  return { agent, res: r, csrf: r.body.data?.csrfToken, user: r.body.data?.user };
}
const post = (c, url, body) => c.agent.post(url).set('X-CSRF-Token', c.csrf).send(body);
const patch = (c, url, body) => c.agent.patch(url).set('X-CSRF-Token', c.csrf).send(body);
const put = (c, url, body) => c.agent.put(url).set('X-CSRF-Token', c.csrf).send(body);
const reg = (email, role = 'CUSTOMER', extra = {}) => request(app).post('/api/auth/register').send({ name: 'Test User', email, password: PW, phone: '03001234567', role, ...extra });

let cat, cust, cust2, prov, prov2, admin, provProfile, booking;

beforeAll(async () => {
  repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(repl.getUri('sahulat_test'));
  app = (await import('../src/app.js')).default;
  M = {
    Category: (await import('../src/models/ServiceCategory.js')).default,
    Profile: (await import('../src/models/ProviderProfile.js')).default,
    History: (await import('../src/models/BookingStatusHistory.js')).default,
    Booking: (await import('../src/models/Booking.js')).default,
    Wallet: (await import('../src/models/Wallet.js')).default,
    Payment: (await import('../src/models/Payment.js')).default,
  };
  await Promise.all(Object.values(M).map((m) => m.init()));
  cat = await M.Category.create({ key: 'plumbing', nameEn: 'Plumbing', nameUr: 'پلمبنگ', basePrice: 1500 });
  await M.Category.create({ key: 'painting', nameEn: 'Painting', nameUr: 'پینٹنگ', basePrice: 8000 });
});
afterAll(async () => { await mongoose.disconnect(); await repl.stop(); });

describe('registration & login', () => {
  test('registers a customer, hides the password hash, sets cookie', async () => {
    const r = await reg('cust@test.pk');
    expect(r.status).toBe(201);
    expect(r.body.data.user.passwordHash).toBeUndefined();
    expect(r.headers['set-cookie'][0]).toMatch(/HttpOnly/);
  });
  test('rejects weak password, duplicate email and ADMIN role', async () => {
    expect((await reg('weak@test.pk', 'CUSTOMER', { password: 'short' })).status).toBe(422);
    expect((await reg('cust@test.pk')).status).toBe(409);
    expect((await reg('sneaky@test.pk', 'ADMIN')).status).toBe(422);
  });
  test('admin registration needs the invite code', async () => {
    const bad = await request(app).post('/api/auth/admin-register').send({ name: 'Boss', email: 'a@test.pk', password: PW, inviteCode: 'nope' });
    expect(bad.status).toBe(403);
    const good = await request(app).post('/api/auth/admin-register').send({ name: 'Boss', email: 'admin@test.pk', password: PW, inviteCode: 'let-me-in-123' });
    expect(good.status).toBe(201);
    expect(good.body.data.user.role).toBe('ADMIN');
  });
  test('login works, wrong password fails with a generic message', async () => {
    cust = await login('cust@test.pk');
    expect(cust.res.status).toBe(200);
    const bad = await request(app).post('/api/auth/login').send({ email: 'cust@test.pk', password: 'Wrong1234' });
    expect(bad.status).toBe(401);
    expect(bad.body.message).toBe('Invalid email or password');
  });
});

describe('JWT, CSRF and role authorization', () => {
  test('missing / invalid JWT is rejected', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    const bad = await request(app).get('/api/auth/me').set('Cookie', 'sahulat_token=garbage.token.value');
    expect(bad.status).toBe(401);
  });
  test('state-changing request without the CSRF header is rejected', async () => {
    const r = await cust.agent.put('/api/users/profile').send({ name: 'No Csrf' });
    expect(r.status).toBe(403);
  });
  test('customers cannot use admin or provider routes', async () => {
    expect((await cust.agent.get('/api/admin/dashboard')).status).toBe(403);
    expect((await cust.agent.get('/api/providers/jobs')).status).toBe(403);
  });
  test('profile update ignores role escalation', async () => {
    const r = await put(cust, '/api/users/profile', { name: 'Ayesha', role: 'ADMIN', isActive: false });
    expect(r.status).toBe(200);
    expect(r.body.data.role).toBe('CUSTOMER');
  });
});

describe('provider verification', () => {
  test('setup providers + admin', async () => {
    await reg('prov@test.pk', 'PROVIDER', { city: 'Karachi', area: 'DHA' });
    await reg('prov2@test.pk', 'PROVIDER', { city: 'Karachi', area: 'DHA' });
    await reg('cust2@test.pk');
    prov = await login('prov@test.pk'); prov2 = await login('prov2@test.pk'); cust2 = await login('cust2@test.pk'); admin = await login('admin@test.pk');
    for (const p of [prov, prov2]) await M.Profile.create({ userId: p.user._id, categoryIds: [cat._id], city: 'Karachi', area: 'DHA', status: 'PENDING', documents: [{ kind: 'CNIC', url: 'https://x/y.jpg', publicId: 'p' }] });
    provProfile = await M.Profile.findOne({ userId: prov.user._id });
    expect(provProfile.status).toBe('PENDING');
  });
  test('a pending provider cannot be booked', async () => {
    const r = await post(cust, '/api/bookings', { categoryId: String(cat._id), providerId: String(prov.user._id), description: 'Leaking tap in kitchen', address: 'House 1, Street 2', city: 'Karachi', area: 'DHA', preferredDate: tomorrow(), timeSlot: '09:00-11:00' });
    expect(r.status).toBe(400);
  });
  test('providers cannot verify themselves; customers cannot verify', async () => {
    expect((await patch(prov, `/api/admin/providers/${provProfile._id}/verify`)).status).toBe(403);
    expect((await patch(cust, `/api/admin/providers/${provProfile._id}/verify`)).status).toBe(403);
    await put(prov, '/api/providers/profile', { status: 'VERIFIED', ratingAvg: 5, bio: 'hello' });
    expect((await M.Profile.findById(provProfile._id)).status).toBe('PENDING');
  });
  test('admin can reject (reason required) then verify', async () => {
    expect((await patch(admin, `/api/admin/providers/${provProfile._id}/reject`, { reason: '' })).status).toBe(422);
    expect((await patch(admin, `/api/admin/providers/${provProfile._id}/verify`)).status).toBe(200);
    const p2 = await M.Profile.findOne({ userId: prov2.user._id });
    expect((await patch(admin, `/api/admin/providers/${p2._id}/verify`)).status).toBe(200);
    expect((await M.Profile.findById(provProfile._id)).status).toBe('VERIFIED');
  });
});

describe('bookings', () => {
  const body = (extra = {}) => ({ categoryId: String(cat._id), description: 'Leaking tap in kitchen', address: 'House 1, Street 2', city: 'Karachi', area: 'DHA', preferredDate: tomorrow(), timeSlot: '09:00-11:00', ...extra });
  test('creates a booking with tracking number and server-side price', async () => {
    const r = await post(cust, '/api/bookings', body({ providerId: String(prov.user._id), price: 1, status: 'COMPLETED' }));
    expect(r.status).toBe(201);
    booking = r.body.data;
    expect(booking.trackingNumber).toMatch(new RegExp(`^SH-${new Date().getFullYear()}-0001$`));
    expect(booking.price).toBe(1500); // client price ignored
    expect(booking.status).toBe('REQUESTED');
  });
  test('tracking numbers stay unique under concurrent creation', async () => {
    const rs = await Promise.all([1, 2, 3, 4, 5].map((i) => post(cust, '/api/bookings', body({ preferredDate: tomorrow(i + 1) }))));
    const nums = rs.map((r) => r.body.data.trackingNumber);
    expect(rs.every((r) => r.status === 201)).toBe(true);
    expect(new Set(nums).size).toBe(5);
  });
  test('double-booking the same provider slot is blocked', async () => {
    const r = await post(cust2, '/api/bookings', body({ providerId: String(prov.user._id) }));
    expect(r.status).toBe(409);
  });
  test('ownership: other customers and other providers get 404', async () => {
    expect((await cust2.agent.get(`/api/bookings/${booking._id}`)).status).toBe(404);
    expect((await prov2.agent.get(`/api/bookings/${booking._id}`)).status).toBe(404);
    expect((await cust.agent.get(`/api/bookings/${booking._id}`)).status).toBe(200);
    expect((await prov.agent.get(`/api/bookings/${booking._id}`)).status).toBe(200);
    expect((await admin.agent.get(`/api/bookings/${booking._id}`)).status).toBe(200);
  });
  test('public tracking reveals only limited fields', async () => {
    const r = await request(app).get(`/api/bookings/track/${booking.trackingNumber}`);
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.data).sort()).toEqual(['category', 'createdAt', 'status', 'trackingNumber']);
  });
});

describe('status transitions & immutable history', () => {
  test('invalid jumps and wrong roles are rejected', async () => {
    expect((await patch(prov, `/api/bookings/${booking._id}/status`, { status: 'COMPLETED' })).status).toBe(400);
    expect((await patch(cust, `/api/bookings/${booking._id}/status`, { status: 'ACCEPTED' })).status).toBe(403);
    expect((await patch(prov2, `/api/bookings/${booking._id}/status`, { status: 'ACCEPTED' })).status).toBe(404); // not their job
  });
  test('provider walks the happy path; each step is recorded', async () => {
    for (const s of ['ACCEPTED', 'ON_THE_WAY', 'IN_PROGRESS']) expect((await patch(prov, `/api/bookings/${booking._id}/status`, { status: s })).status).toBe(200);
    const rows = await M.History.find({ bookingId: booking._id }).sort({ createdAt: 1 });
    expect(rows.map((h) => h.toStatus)).toEqual(['REQUESTED', 'ACCEPTED', 'ON_THE_WAY', 'IN_PROGRESS']);
    expect(rows[1].fromStatus).toBe('REQUESTED');
    expect(String(rows[1].actorId)).toBe(String(prov.user._id));
  });
  test('history is append-only', async () => {
    const h = await M.History.findOne({ bookingId: booking._id });
    await expect(M.History.updateOne({ _id: h._id }, { note: 'hacked' })).rejects.toThrow(/append-only/);
    await expect(M.History.deleteMany({ bookingId: booking._id })).rejects.toThrow(/append-only/);
    h.note = 'edited';
    await expect(h.save()).rejects.toThrow(/append-only/);
    expect(await M.History.countDocuments({ bookingId: booking._id })).toBe(4);
  });
});

describe('reviews (eligibility)', () => {
  test('cannot review before completion', async () => {
    expect((await post(cust, '/api/reviews', { bookingId: booking._id, rating: 5 })).status).toBe(400);
  });
});

describe('wallet payments', () => {
  test('cannot pay without an idempotency key', async () => {
    expect((await post(cust, '/api/payments', { bookingId: booking._id })).status).toBe(400);
  });
  test('pays once; same key replays without charging twice; client amount is ignored', async () => {
    const key = 'idem-key-0001-abcd';
    const a = await cust.agent.post('/api/payments').set('X-CSRF-Token', cust.csrf).set('Idempotency-Key', key).send({ bookingId: booking._id, amount: 1 });
    expect(a.status).toBe(201);
    expect(a.body.data.amount).toBe(1500);
    const b = await cust.agent.post('/api/payments').set('X-CSRF-Token', cust.csrf).set('Idempotency-Key', key).send({ bookingId: booking._id });
    expect(b.status).toBe(200); expect(b.body.data.replay).toBe(true);
    const w = await M.Wallet.findOne({ userId: cust.user._id });
    expect(w.balance).toBe(5000 - 1500);
  });
  test('duplicate payment with a new key is blocked', async () => {
    const r = await cust.agent.post('/api/payments').set('X-CSRF-Token', cust.csrf).set('Idempotency-Key', 'idem-key-0002-zzzz').send({ bookingId: booking._id });
    expect(r.status).toBe(409);
    expect(await M.Payment.countDocuments({ bookingId: booking._id, status: 'SUCCESSFUL' })).toBe(1);
  });
  test('concurrent payments with different keys charge only once', async () => {
    const b = (await post(cust, '/api/bookings', { categoryId: String(cat._id), providerId: String(prov2.user._id), description: 'Second leaking tap', address: 'House 5, Street 9', city: 'Karachi', area: 'DHA', preferredDate: tomorrow(3), timeSlot: '14:00-16:00' })).body.data;
    expect((await patch(prov2, `/api/bookings/${b._id}/status`, { status: 'ACCEPTED' })).status).toBe(200);
    const before = (await M.Wallet.findOne({ userId: cust.user._id })).balance;
    const rs = await Promise.all(['concurrent-key-aaaa', 'concurrent-key-bbbb', 'concurrent-key-cccc'].map((k) => cust.agent.post('/api/payments').set('X-CSRF-Token', cust.csrf).set('Idempotency-Key', k).send({ bookingId: b._id })));
    expect(rs.filter((r) => r.status === 201).length).toBe(1);
    expect((await M.Wallet.findOne({ userId: cust.user._id })).balance).toBe(before - 1500);
  });
  test("another customer cannot pay (or even see) someone else's booking", async () => {
    const r = await cust2.agent.post('/api/payments').set('X-CSRF-Token', cust2.csrf).set('Idempotency-Key', 'other-cust-key-1').send({ bookingId: booking._id });
    expect(r.status).toBe(404);
  });
  test('insufficient balance returns 402 and does not charge', async () => {
    const paint = await M.Category.findOne({ key: 'painting' });
    const b = (await post(cust2, '/api/bookings', { categoryId: String(paint._id), providerId: String(prov.user._id), description: 'Paint the whole living room', address: 'House 7, Street 3', city: 'Karachi', area: 'DHA', preferredDate: tomorrow(6), timeSlot: '16:00-18:00' }));
    expect(b.status).toBe(400); // provider does not offer painting
    const open = (await post(cust2, '/api/bookings', { categoryId: String(paint._id), description: 'Paint the whole living room', address: 'House 7, Street 3', city: 'Karachi', area: 'DHA', preferredDate: tomorrow(6), timeSlot: '16:00-18:00' })).body.data;
    await M.Booking.updateOne({ _id: open._id }, { status: 'ACCEPTED', providerId: prov.user._id }); // simulate acceptance
    const r = await cust2.agent.post('/api/payments').set('X-CSRF-Token', cust2.csrf).set('Idempotency-Key', 'poor-cust-key-01').send({ bookingId: open._id });
    expect(r.status).toBe(402);
    expect((await M.Wallet.findOne({ userId: cust2.user._id })).balance).toBe(5000);
  });
});

describe('completion, refund rules and reviews', () => {
  test('provider completes, customer reviews once, rating updates', async () => {
    expect((await patch(prov, `/api/bookings/${booking._id}/status`, { status: 'COMPLETED' })).status).toBe(200);
    expect((await post(cust2, '/api/reviews', { bookingId: booking._id, rating: 5 })).status).toBe(404); // not their booking
    const r = await post(cust, '/api/reviews', { bookingId: booking._id, rating: 4, comment: 'Good job' });
    expect(r.status).toBe(201);
    expect((await post(cust, '/api/reviews', { bookingId: booking._id, rating: 5 })).status).toBe(409);
    const p = await M.Profile.findOne({ userId: prov.user._id });
    expect(p.ratingAvg).toBe(4); expect(p.ratingCount).toBe(1);
  });
  test('completed bookings cannot be cancelled', async () => {
    expect((await patch(cust, `/api/bookings/${booking._id}/status`, { status: 'CANCELLED' })).status).toBe(400);
  });
  test('cancelling a paid booking refunds the wallet', async () => {
    const list = await cust.agent.get('/api/bookings/my?status=ACCEPTED');
    const paid = list.body.data.find((b) => b.paymentStatus === 'PAID');
    expect(paid).toBeTruthy();
    const before = (await M.Wallet.findOne({ userId: cust.user._id })).balance;
    expect((await patch(cust, `/api/bookings/${paid._id}/status`, { status: 'CANCELLED', note: 'Changed my mind' })).status).toBe(200);
    expect((await M.Wallet.findOne({ userId: cust.user._id })).balance).toBe(before + 1500);
  });
  test('receipt is visible to the owner only', async () => {
    const pay = await M.Payment.findOne({ bookingId: booking._id });
    const ok = await cust.agent.get(`/api/payments/${pay._id}/receipt`);
    expect(ok.status).toBe(200); expect(ok.body.data.trackUrl).toContain(booking.trackingNumber);
    expect((await cust2.agent.get(`/api/payments/${pay._id}/receipt`)).status).toBe(404);
  });
});
