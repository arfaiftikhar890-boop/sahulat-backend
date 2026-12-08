// DEMO DATA SEED. Development only: refuses to run when NODE_ENV=production.
//   npm run seed          -> adds demo data if it is not there yet
//   npm run seed:reset    -> WIPES every collection, then re-seeds
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { env, assertEnv } from '../config/env.js';
import { connectDB } from '../config/db.js';
import User from '../models/User.js';
import ServiceCategory from '../models/ServiceCategory.js';
import ProviderProfile from '../models/ProviderProfile.js';
import Booking from '../models/Booking.js';
import BookingStatusHistory from '../models/BookingStatusHistory.js';
import Wallet from '../models/Wallet.js';
import WalletTransaction from '../models/WalletTransaction.js';
import Payment from '../models/Payment.js';
import Notification from '../models/Notification.js';
import Review from '../models/Review.js';
import { nextSeq } from '../models/BookingCounter.js';
import { slotKeyFor, recomputeRating } from '../services/providerService.js';

if (env.isProd) { console.error('Refusing to seed: NODE_ENV=production.'); process.exit(1); }
assertEnv();
await connectDB();

const PASSWORD = process.env.DEMO_PASSWORD || 'Demo@12345';
const BALANCE = Number(process.env.DEMO_WALLET_BALANCE) || 50000;
const DAY = 864e5;

if (process.argv.includes('--reset')) {
  for (const c of await mongoose.connection.db.collections()) await c.deleteMany({}); // raw driver: bypasses the immutability hooks on purpose
  console.log('Database wiped.');
} else if (await User.exists({ email: 'admin@sahulat.demo' })) {
  console.log('Demo data already present. Use "npm run seed:reset" to rebuild it.'); await mongoose.disconnect(); process.exit(0);
}

const hash = await bcrypt.hash(PASSWORD, 10);
const mkUser = (name, email, role, extra = {}) => User.create({ name, email, role, phone: '03001234567', passwordHash: hash, city: 'Karachi', area: 'Gulshan-e-Iqbal', ...extra });

// ---- Services ----
const CATS = [
  ['cleaning', 'Home Cleaning', 'گھر کی صفائی', 'Sparkles', 2500, 'Deep and regular cleaning for homes and apartments.', 'گھروں اور اپارٹمنٹس کی مکمل صفائی۔'],
  ['plumbing', 'Plumbing', 'پلمبنگ', 'Droplets', 1500, 'Leaks, taps, geysers and drainage fixed fast.', 'لیکیج، نل، گیزر اور نکاسی کی فوری مرمت۔'],
  ['electrical', 'Electrical Repairs', 'بجلی کی مرمت', 'Zap', 1200, 'Wiring, switches, fans and safe electrical fixes.', 'وائرنگ، سوئچ، پنکھے اور محفوظ بجلی کا کام۔'],
  ['ac_repair', 'AC Repair', 'اے سی کی مرمت', 'Wind', 3000, 'AC servicing, gas refill and repair.', 'اے سی سروس، گیس اور مرمت۔'],
  ['appliance', 'Appliance Repair', 'گھریلو آلات کی مرمت', 'WashingMachine', 2000, 'Washing machines, fridges, ovens and more.', 'واشنگ مشین، فریج، اوون اور مزید۔'],
  ['painting', 'Home Painting', 'گھر کی پینٹنگ', 'PaintRoller', 8000, 'Interior and exterior painting by pros.', 'ماہرین کے ہاتھوں اندرونی اور بیرونی پینٹنگ۔'],
  ['healthcare', 'Healthcare Appointment', 'صحت کی اپائنٹمنٹ', 'Stethoscope', 1500, 'Book clinic and lab appointments.', 'کلینک اور لیب کی اپائنٹمنٹ بک کریں۔'],
  ['doctor', 'Doctor Consultation', 'ڈاکٹر سے مشورہ', 'HeartPulse', 2000, 'Consult a doctor at home or online.', 'گھر پر یا آن لائن ڈاکٹر سے مشورہ۔'],
  ['nursing', 'Nursing Services', 'نرسنگ سروسز', 'Syringe', 3500, 'Trained nurses for home care.', 'گھر کی دیکھ بھال کے لیے تربیت یافتہ نرسیں۔'],
  ['tutoring', 'Tutoring', 'ٹیوٹرنگ', 'GraduationCap', 1800, 'One-to-one help with school subjects.', 'اسکول کے مضامین میں انفرادی مدد۔'],
  ['tuition', 'Home Tuition', 'ہوم ٹیوشن', 'BookOpen', 12000, 'Monthly home tuition by vetted teachers.', 'جانچ شدہ اساتذہ سے ماہانہ ہوم ٹیوشن۔'],
  ['other', 'Other Services', 'دیگر خدمات', 'Hammer', 1000, 'Carpentry, movers and other everyday help.', 'بڑھئی، سامان کی منتقلی اور دیگر خدمات۔'],
];
const cat = {};
for (const [i, c] of CATS.entries()) cat[c[0]] = await ServiceCategory.create({ key: c[0], nameEn: c[1], nameUr: c[2], icon: c[3], basePrice: c[4], descriptionEn: c[5], descriptionUr: c[6], sortOrder: i });

// ---- Users ----
const admin = await mkUser('Sahulat Admin', 'admin@sahulat.demo', 'ADMIN');
const customer = await mkUser('Ayesha Khan', 'customer@sahulat.demo', 'CUSTOMER');
const extraCustomers = [];
for (const [n, e, city, area] of [['Bilal Ahmed', 'bilal@sahulat.demo', 'Lahore', 'Gulberg'], ['Sana Malik', 'sana@sahulat.demo', 'Islamabad', 'F-7']]) extraCustomers.push(await mkUser(n, e, 'CUSTOMER', { city, area }));
for (const u of [customer, ...extraCustomers]) {
  const w = await Wallet.create({ userId: u._id, balance: BALANCE });
  await WalletTransaction.create({ walletId: w._id, userId: u._id, type: 'CREDIT', amount: BALANCE, balanceAfter: BALANCE, reason: 'SEED', reference: `SEED-${u._id}` });
}

const P = [ // name, email, category, city, area, years, rate, rating-ish
  ['Usman Raza', 'provider@sahulat.demo', 'plumbing', 'Karachi', 'Gulshan-e-Iqbal', 8, 1800],
  ['Hamza Sheikh', 'hamza@sahulat.demo', 'plumbing', 'Karachi', 'DHA', 5, 2000],
  ['Imran Qureshi', 'imran@sahulat.demo', 'electrical', 'Karachi', 'North Nazimabad', 10, 1500],
  ['Noor Fatima', 'noor@sahulat.demo', 'cleaning', 'Karachi', 'Clifton', 4, 3000],
  ['Dr. Saad Iqbal', 'saad@sahulat.demo', 'doctor', 'Karachi', 'Gulshan-e-Iqbal', 12, 2500],
  ['Kamran Ali', 'kamran@sahulat.demo', 'ac_repair', 'Lahore', 'Gulberg', 7, 3500],
  ['Farah Naseem', 'farah@sahulat.demo', 'tutoring', 'Islamabad', 'F-7', 6, 2000],
];
const prov = [];
for (const [name, email, c, city, area, yrs, rate] of P) {
  const u = await mkUser(name, email, 'PROVIDER', { city, area });
  const doc = (kind) => ({ kind, url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg', publicId: 'sample', resourceType: 'image', format: 'jpg', deliveryType: 'upload', originalName: `${kind.toLowerCase()}.jpg`, mimeType: 'image/jpeg', size: 120000 });
  const p = await ProviderProfile.create({ userId: u._id, categoryIds: [cat[c]._id], city, area, experienceYears: yrs, rate, bio: `${yrs} years of trusted ${cat[c].nameEn.toLowerCase()} work in ${area}, ${city}. On time, tidy and fairly priced.`,
    documents: [doc('CNIC'), doc('PROFILE_IMAGE')], status: 'VERIFIED', verifiedAt: new Date(), verifiedBy: admin._id });
  prov.push({ u, p, c });
}
const pendingU = await mkUser('Zainab Siddiqui', 'pending@sahulat.demo', 'PROVIDER');
await ProviderProfile.create({ userId: pendingU._id, categoryIds: [cat.nursing._id], city: 'Karachi', area: 'Gulshan-e-Iqbal', experienceYears: 3, bio: 'Registered nurse with home-care experience.',
  documents: ['CNIC', 'CERTIFICATE'].map((kind) => ({ kind, url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg', publicId: 'sample', resourceType: 'image', format: 'jpg', deliveryType: 'upload', originalName: `${kind.toLowerCase()}.jpg`, mimeType: 'image/jpeg', size: 98000 })), status: 'PENDING' });

// ---- Bookings in every lifecycle state ----
const PATH = { REQUESTED: ['REQUESTED'], ACCEPTED: ['REQUESTED', 'ACCEPTED'], ON_THE_WAY: ['REQUESTED', 'ACCEPTED', 'ON_THE_WAY'], IN_PROGRESS: ['REQUESTED', 'ACCEPTED', 'ON_THE_WAY', 'IN_PROGRESS'], COMPLETED: ['REQUESTED', 'ACCEPTED', 'ON_THE_WAY', 'IN_PROGRESS', 'COMPLETED'], CANCELLED: ['REQUESTED', 'CANCELLED'] };
const SLOT = ['09:00-11:00', '11:00-13:00', '14:00-16:00', '16:00-18:00', '18:00-20:00'];
let n = 0;
async function booking({ cust, pv, status, daysAgo = 0, ahead = 1, paid = false, rating, desc }) {
  const created = new Date(Date.now() - daysAgo * DAY);
  const day = new Date(Date.now() + ahead * DAY); day.setUTCHours(0, 0, 0, 0);
  const slot = SLOT[n % SLOT.length]; n += 1;
  const seq = await nextSeq(`booking-${new Date().getFullYear()}`);
  const active = ['ACCEPTED', 'ON_THE_WAY', 'IN_PROGRESS'].includes(status);
  const assigned = status !== 'REQUESTED' && pv;
  const b = await Booking.create({
    trackingNumber: `SH-${new Date().getFullYear()}-${String(seq).padStart(4, '0')}`, customerId: cust._id, providerId: assigned ? pv.u._id : null, categoryId: cat[pv.c]._id,
    description: desc || `Need ${cat[pv.c].nameEn.toLowerCase()} help at home.`, address: `House ${10 + n}, Street ${n + 2}`, city: pv.p.city, area: pv.p.area, preferredDate: day, timeSlot: slot,
    price: pv.p.rate, status, paymentStatus: paid ? 'PAID' : 'UNPAID', createdAt: created,
    ...(active && assigned ? { slotKey: slotKeyFor(pv.u._id, day, slot) } : {}), ...(status === 'COMPLETED' ? { completedAt: created } : {}),
  });
  let prev = null;
  for (const [i, s] of PATH[status].entries()) {
    await BookingStatusHistory.create({ bookingId: b._id, fromStatus: prev, toStatus: s, actorId: i === 0 || s === 'CANCELLED' ? cust._id : pv.u._id, actorRole: i === 0 || s === 'CANCELLED' ? 'CUSTOMER' : 'PROVIDER', note: i === 0 ? 'Booking created' : undefined, createdAt: new Date(created.getTime() + i * 3600e3) });
    prev = s;
  }
  if (paid) {
    const w = await Wallet.findOneAndUpdate({ userId: cust._id }, { $inc: { balance: -b.price } }, { new: true });
    const pid = new mongoose.Types.ObjectId(); const ref = `WTX-SEED${String(seq).padStart(4, '0')}`;
    await WalletTransaction.create({ walletId: w._id, userId: cust._id, type: 'DEBIT', amount: b.price, balanceAfter: w.balance, reason: 'BOOKING_PAYMENT', reference: ref, bookingId: b._id, paymentId: pid, createdAt: created });
    await Payment.create({ _id: pid, customerId: cust._id, providerId: pv.u._id, bookingId: b._id, amount: b.price, status: 'SUCCESSFUL', idempotencyKey: `seed-${seq}-key`, receiptNumber: `RCPT-${new Date().getFullYear()}-${String(seq).padStart(6, '0')}`, transactionRef: ref, activeKey: String(b._id), paidAt: new Date(created.getTime() + 5 * 3600e3), createdAt: created });
  }
  if (rating) await Review.create({ bookingId: b._id, customerId: cust._id, providerId: pv.u._id, rating, comment: rating >= 4 ? 'Professional, on time and tidy. Would book again.' : 'Job was done but arrived a little late.' });
  return b;
}

const plumber = prov[0];
// The demo customer's journey, one booking per state
await booking({ cust: customer, pv: plumber, status: 'REQUESTED', ahead: 2, desc: 'Kitchen tap is leaking and the sink drains slowly.' });
await booking({ cust: customer, pv: plumber, status: 'ACCEPTED', ahead: 1, desc: 'Bathroom flush tank keeps running.' });
await booking({ cust: customer, pv: prov[2], status: 'ON_THE_WAY', ahead: 0, desc: 'Two ceiling fans stopped working.' });
await booking({ cust: customer, pv: prov[3], status: 'IN_PROGRESS', ahead: 0, desc: 'Deep clean of a 2-bedroom apartment.' });
await booking({ cust: customer, pv: plumber, status: 'COMPLETED', daysAgo: 6, ahead: -6, paid: true, rating: 5, desc: 'Replaced geyser pipe.' });
await booking({ cust: customer, pv: prov[1], status: 'CANCELLED', daysAgo: 3, ahead: 2, desc: 'Needed an urgent drain check.' });
// Marketplace activity for the analytics charts (past 30 days)
const pool = [[extraCustomers[0], prov[5]], [extraCustomers[1], prov[6]], [customer, prov[4]], [customer, prov[1]], [extraCustomers[0], prov[5]], [extraCustomers[1], prov[6]], [customer, prov[2]], [customer, prov[3]]];
for (const [i, [c, pv]] of pool.entries()) await booking({ cust: c, pv, status: 'COMPLETED', daysAgo: 2 + i * 3, ahead: -(2 + i * 3), paid: true, rating: [5, 4, 5, 3, 5, 4, 5, 4][i] });
await booking({ cust: extraCustomers[0], pv: prov[5], status: 'CANCELLED', daysAgo: 9, ahead: 1 });
for (const pv of prov) await recomputeRating(pv.u._id);

// ---- Notifications ----
const tpl = (userId, title, titleUr, message, messageUr, type = 'BOOKING') => ({ userId, title, titleUr, message, messageUr, type });
await Notification.insertMany([
  tpl(customer._id, 'Booking accepted', 'بکنگ قبول ہو گئی', 'Usman Raza accepted your booking.', 'عثمان رضا نے آپ کی بکنگ قبول کر لی۔'),
  tpl(customer._id, 'Provider is on the way', 'فراہم کنندہ راستے میں ہے', 'Imran Qureshi is on the way.', 'عمران قریشی راستے میں ہیں۔'),
  tpl(customer._id, 'Payment successful', 'ادائیگی کامیاب', 'You paid for your completed plumbing job.', 'آپ نے مکمل پلمبنگ کام کی ادائیگی کی۔', 'PAYMENT'),
  tpl(plumber.u._id, 'New job request', 'نئی کام کی درخواست', 'Plumbing in Gulshan-e-Iqbal, Karachi.', 'پلمبنگ — گلشن اقبال، کراچی۔'),
  tpl(plumber.u._id, 'Payment received', 'ادائیگی موصول ہوئی', 'You received a payment for a completed job.', 'مکمل کام کی ادائیگی موصول ہوئی۔', 'PAYMENT'),
  tpl(admin._id, 'New provider application', 'فراہم کنندہ کی نئی درخواست', 'Zainab Siddiqui applied as Nursing Services in Karachi.', 'زینب صدیقی نے کراچی میں نرسنگ کے لیے درخواست دی۔', 'PROVIDER'),
  tpl(admin._id, 'New booking', 'نئی بکنگ', 'A new plumbing booking was placed in Karachi.', 'کراچی میں پلمبنگ کی نئی بکنگ ہوئی۔'),
]);

console.log(`\nSeed complete. Password for every demo account: ${PASSWORD}`);
console.log('  customer@sahulat.demo  |  provider@sahulat.demo (verified plumber)  |  admin@sahulat.demo  |  pending@sahulat.demo (awaiting review)');
await mongoose.disconnect();
