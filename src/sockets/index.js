import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import User from '../models/User.js';
import { setIO } from './io.js';

// Authenticated Socket.IO. The client sends a short-lived "socket token" (from /api/auth/socket-token).
// Rooms are joined BY THE SERVER from the verified identity. Clients cannot request rooms,
// so supplying someone else's user id does nothing.
export function initSocket(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: (origin, cb) => cb(null, !origin || env.corsOrigins.includes(origin)),
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error('Authentication required'));
      const payload = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
      if (payload.purpose !== 'socket') return next(new Error('Invalid token'));
      const user = await User.findById(payload.sub).select('_id role isActive');
      if (!user || !user.isActive) return next(new Error('Account unavailable'));
      socket.data.userId = String(user._id);
      socket.data.role = user.role;
      next();
    } catch { next(new Error('Invalid or expired token')); }
  });

  io.on('connection', (socket) => {
    socket.join(`user:${socket.data.userId}`);
    if (socket.data.role === 'ADMIN') socket.join('role:ADMIN');
    // Intentionally NO client-controlled "join" events.
  });

  setIO(io);
  return io;
}
