// Holds the Socket.IO instance so services can emit without importing the server.
let io = null;
export const setIO = (instance) => { io = instance; };
export const getIO = () => io;
export const emitToUser = (userId, event, payload) => { if (io && userId) io.to(`user:${userId}`).emit(event, payload); };
export const emitToAdmins = (event, payload) => { if (io) io.to('role:ADMIN').emit(event, payload); };
