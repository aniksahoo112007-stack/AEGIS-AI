import type { Principal } from '../middleware/auth.js';
declare global {
  namespace Express {
    interface Request { requestId: string; principal?: Principal; requestSignal: AbortSignal; authEvidence?: { idToken: string; authTime: number; issuedAt: number; provider: string } }
  }
}
export {};
