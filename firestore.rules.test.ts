/**
 * Firestore Rules Verification Suite (Phase 0 TDD)
 * Validates the Dirty Dozen adversarial cases against firestore.rules.
 */
export const DIRTY_DOZEN_CASES = [
  { name: 'Unauthenticated create on /records/rec_1', expected: 'PERMISSION_DENIED' },
  { name: 'Unverified email write on /records/rec_2', expected: 'PERMISSION_DENIED' },
  { name: 'Identity spoofing with mismatched ownerId', expected: 'PERMISSION_DENIED' },
  { name: 'Shadow field injection (extra undocumented key)', expected: 'PERMISSION_DENIED' },
  { name: 'Client timestamp forgery (createdAt != request.time)', expected: 'PERMISSION_DENIED' },
  { name: 'Immutable ownerId mutation on update', expected: 'PERMISSION_DENIED' },
  { name: 'Immutable createdAt mutation on update', expected: 'PERMISSION_DENIED' },
  { name: 'Oversized title string (> 200 chars)', expected: 'PERMISSION_DENIED' },
  { name: 'Path variable poisoning (invalid recordId characters)', expected: 'PERMISSION_DENIED' },
  { name: 'Invalid status enum value', expected: 'PERMISSION_DENIED' },
  { name: 'Terminal archived record modification by non-admin', expected: 'PERMISSION_DENIED' },
  { name: 'Unscoped collection list query without ownerId filter', expected: 'PERMISSION_DENIED' },
] as const;
