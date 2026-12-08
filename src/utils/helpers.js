// Small shared helpers: async wrapper, uniform responses, pagination, CSV.
export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const ok = (res, data = null, meta, status = 200) => res.status(status).json({ success: true, data, ...(meta ? { meta } : {}) });

export function getPaging(req, defLimit = 10) {
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || defLimit, 1), 50);
  return { page, limit, skip: (page - 1) * limit };
}
export const pageMeta = (page, limit, total) => ({ page, limit, total, pages: Math.max(Math.ceil(total / limit), 1) });

// Always coerce query values to strings so objects like ?status[$ne]=x can never reach MongoDB.
export const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
export const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// CSV with protection against spreadsheet formula injection.
export function toCsv(rows, columns) {
  const cell = (v) => {
    let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  return [columns.map((c) => cell(c.label)).join(','), ...rows.map((r) => columns.map((c) => cell(c.value(r))).join(','))].join('\n');
}

export const SLOTS = ['09:00-11:00', '11:00-13:00', '14:00-16:00', '16:00-18:00', '18:00-20:00'];
