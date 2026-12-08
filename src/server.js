import http from 'http';
import mongoose from 'mongoose';
import { env, assertEnv } from './config/env.js';
import { connectDB } from './config/db.js';
import app from './app.js';
import { initSocket } from './sockets/index.js';

assertEnv();
await connectDB();

// A persistent Node server (NOT serverless) so Socket.IO connections stay open.
const server = http.createServer(app);
initSocket(server);
server.listen(env.port, () => console.log(`Sahulat API listening on :${env.port} (${env.nodeEnv})`));

const shutdown = () => server.close(() => mongoose.disconnect().then(() => process.exit(0)));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
