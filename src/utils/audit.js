import AdminAuditLog from '../models/AdminAuditLog.js';

// Every sensitive admin action is recorded. A logging failure must never break the request.
export async function audit(req, action, targetType, targetId, details = {}) {
  try {
    await AdminAuditLog.create({ adminId: req.user?._id, action, targetType, targetId: String(targetId ?? ''), details, ip: req.ip });
  } catch (e) { console.error('audit log failed:', e.message); }
}
