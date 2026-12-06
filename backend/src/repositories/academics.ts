import type { Firestore, Query } from 'firebase-admin/firestore';
import { classroomSchema, digitalTwinSchema, type Dashboard } from '@aegis/shared';
import type { Principal } from '../middleware/auth.js';
import { ApiError } from '../utils/errors.js';
import type { Env } from '../config/env.js';

export interface AcademicRepository { dashboard(actor: Principal): Promise<Dashboard> }
const LIMIT = 100;
export class FirestoreAcademicRepository implements AcademicRepository {
  constructor(private db: Firestore, private env: Env) {}
  async dashboard(actor: Principal): Promise<Dashboard> {
    const result: Dashboard = {
      mode: this.env.FIREBASE_MODE, aiMode: this.env.AI_PROVIDER, role: actor.role,
      institutionName: null, twin: null, classrooms: [], studentCount: 0, enrollmentCount: 0,
      countsLimited: false, notifications: [],
    };
    if (!actor.institutionId) return result;
    if (actor.profile.passwordChangeRequired) throw new ApiError(403, 'PASSWORD_CHANGE_REQUIRED', 'Complete account setup before accessing academic records.');
    if (!actor.emailVerified) throw new ApiError(403, 'EMAIL_UNVERIFIED', 'Verify your email before accessing academic records.');
    const scope = actor.institutionId;
    const institution = await this.db.collection('institutions').doc(scope).get();
    if (!institution.exists || institution.data()?.status !== 'active') throw new ApiError(403, 'INSTITUTION_UNAVAILABLE', 'Your institution is not currently available. Contact its administrator.');
    result.institutionName = String(institution.data()?.name ?? 'Institution');
    if (actor.role === 'student') {
      // Canonical twin id is the authenticated uid. No arbitrary target id is accepted.
      const twin = await this.db.collection('digitalTwins').doc(actor.uid).get();
      if (twin.exists) {
        const parsed = digitalTwinSchema.parse(twin.data());
        if (parsed.studentId !== actor.uid || parsed.institutionId !== scope) throw new ApiError(403, 'SCOPE_MISMATCH', 'This academic record is unavailable.');
        result.twin = parsed;
      }
      const enrollments = await this.db.collection('enrollments').where('institutionId', '==', scope).where('studentId', '==', actor.uid).where('status', '==', 'active').limit(LIMIT + 1).get();
      result.enrollmentCount = Math.min(enrollments.size, LIMIT);
      result.countsLimited = enrollments.size > LIMIT;
      const ids = [...new Set(enrollments.docs.slice(0, LIMIT).map(d => String(d.data().classroomId)))];
      const rooms = ids.length ? await this.db.getAll(...ids.map(id => this.db.collection('classrooms').doc(id))) : [];
      result.classrooms = rooms.filter(d => d.exists && d.data()?.institutionId === scope && d.data()?.status === 'active').map(d => classroomSchema.parse(d.data()));
    } else {
      let query: Query = this.db.collection('classrooms').where('institutionId', '==', scope).where('status', '==', 'active');
      if (actor.role === 'faculty') query = query.where('facultyIds', 'array-contains', actor.uid);
      const rooms = await query.limit(LIMIT + 1).get();
      result.classrooms = rooms.docs.slice(0, LIMIT).map(d => classroomSchema.parse(d.data()));
      result.countsLimited = rooms.size > LIMIT;
      const students = new Set<string>();
      // Each query is institution AND assigned-classroom scoped; no staff-wide student scan.
      for (const room of result.classrooms) {
        const enrolled = await this.db.collection('enrollments').where('institutionId', '==', scope).where('classroomId', '==', room.id).where('status', '==', 'active').limit(LIMIT + 1).get();
        result.countsLimited ||= enrolled.size > LIMIT;
        result.enrollmentCount += Math.min(enrolled.size, LIMIT);
        enrolled.docs.slice(0, LIMIT).forEach(doc => students.add(String(doc.data().studentId)));
      }
      result.studentCount = students.size;
    }
    return result;
  }
}
