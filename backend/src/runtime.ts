import { parseEnv } from './config/env.js';
import { firebaseServices } from './config/firebase.js';
import { createApp } from './app.js';
import { FirestoreUserRepository } from './repositories/users.js';
import { FirestoreAcademicRepository } from './repositories/academics.js';
import { FirestoreAcademicStore } from './repositories/academic-store.js';
import { CommandCenterRepository } from './repositories/command-center.js';
import { firebaseAccountIdentity } from './services/account-identity.js';
import { firebaseCredentials } from './services/firebase-credentials.js';
import { AccountSecurityRepository } from './repositories/account-security.js';
import { AccountManagementRepository } from './repositories/account-management.js';
import { AccountEmailRepository } from './repositories/account-email.js';
import { brevoTransport, firebaseEmailActions } from './services/account-email.js';

/** Vercel composition root: no listener, process handlers or eager network probes. */
export async function createServerlessApp() {
  const env = parseEnv(process.env);
  if (env.FIREBASE_MODE !== 'production') throw new Error('Serverless deployment requires approved cloud Firebase.');
  const { auth, db, verifyCredentials } = firebaseServices(env);
  const store = new FirestoreAcademicStore(db), commandCenter = new CommandCenterRepository(store, env);
  const identity = firebaseAccountIdentity(auth);
  return createApp({ env, verifyToken: token => auth.verifyIdToken(token, true),
    users: new FirestoreUserRepository(db, false), academics: new FirestoreAcademicRepository(db, env),
    commandCenter, provisioning: commandCenter.provisioning(identity), accountManagement: new AccountManagementRepository(store, identity, env.ACCOUNT_PASSWORD_MIN_LENGTH),
    accountSecurity: new AccountSecurityRepository(store, firebaseCredentials(env, auth), env.ACCOUNT_PASSWORD_MIN_LENGTH),
    accountEmail: new AccountEmailRepository(store, env, firebaseEmailActions(env, auth), brevoTransport(env)),
    ready: verifyCredentials,
  });
}
