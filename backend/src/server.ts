import { parseEnv } from './config/env.js';
import { firebaseServices } from './config/firebase.js';
import { createApp } from './app.js';
import { FirestoreUserRepository } from './repositories/users.js';
import { FirestoreAcademicRepository } from './repositories/academics.js';
import { logger } from './utils/logger.js';
import { FirestoreAcademicStore } from './repositories/academic-store.js';
import { CommandCenterRepository } from './repositories/command-center.js';
import { firebaseAccountIdentity } from './services/account-identity.js';
import { firebaseCredentials } from './services/firebase-credentials.js';
import { AccountSecurityRepository } from './repositories/account-security.js';
import { AccountManagementRepository } from './repositories/account-management.js';
import { AccountEmailRepository } from './repositories/account-email.js';
import { brevoTransport, firebaseEmailActions } from './services/account-email.js';

const env = parseEnv(process.env);
const { auth, db, verifyCredentials } = firebaseServices(env);
await verifyCredentials();
const store = new FirestoreAcademicStore(db), commandCenter = new CommandCenterRepository(store, env);
const identity = firebaseAccountIdentity(auth);
const app = createApp({ env, verifyToken: token => auth.verifyIdToken(token, true),
  users: new FirestoreUserRepository(db, env.FIREBASE_MODE === 'emulator'), academics: new FirestoreAcademicRepository(db, env),
  commandCenter, provisioning: commandCenter.provisioning(identity), accountManagement: new AccountManagementRepository(store, identity, env.ACCOUNT_PASSWORD_MIN_LENGTH),
  accountSecurity: new AccountSecurityRepository(store, firebaseCredentials(env, auth), env.ACCOUNT_PASSWORD_MIN_LENGTH),
  accountEmail: new AccountEmailRepository(store, env, firebaseEmailActions(env, auth), brevoTransport(env)),
  ready: async () => { await db.collection('systemSettings').doc('health').get(); },
});
const server = app.listen(env.PORT, env.FIREBASE_MODE === 'emulator' ? '127.0.0.1' : '0.0.0.0', () => {
  logger.info({ port: env.PORT, mode: env.FIREBASE_MODE, aiMode: env.AI_PROVIDER }, 'AEGIS API started');
});
server.requestTimeout = env.REQUEST_TIMEOUT_MS;
server.headersTimeout = Math.min(10000, env.REQUEST_TIMEOUT_MS);
server.keepAliveTimeout = 5000;
let stopping = false;
function shutdown() {
  if (stopping) return; stopping = true;
  logger.info('Shutting down');
  server.close(() => { void db.terminate().then(() => process.exit(0)); });
  const forced = setTimeout(() => { server.closeAllConnections(); process.exit(1); }, 10000);
  forced.unref();
}
process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
