# Nexus Security Specification (Phase 0)

## 1. Data Invariants
1. Every record in `/records/{recordId}` must have a valid `ownerId` matching `request.auth.uid` on creation, and `ownerId` and `createdAt` are immutable after creation.
2. All writes (`create`, `update`, `delete`) require an authenticated user with `email_verified == true`.
3. `createdAt` and `updatedAt` timestamps must strictly equal `request.time` (server time), preventing client timestamp forgery.
4. `recordId` and `runId` path parameters must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters to block path poisoning.
5. `records` reaching terminal status `archived` are locked from further updates except by an administrator.
6. `allow list` queries strictly filter by `resource.data.ownerId == request.auth.uid || isAdmin()`, never trusting client-side filters alone.
7. `pipeline_runs` are append-only audit records (`allow update: if false`).

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Create**: Missing `request.auth` creating `/records/rec_1`.
2. **Unverified Email Write**: `request.auth.token.email_verified == false` attempting create.
3. **Identity Spoofing**: Authenticated user A setting `ownerId: "user_B"`.
4. **Shadow Field Injection**: Create payload containing extra field `isAdminApproved: true`.
5. **Client Timestamp Forgery**: Create payload with `createdAt` not equal to `request.time`.
6. **Immutable Owner Mutation**: Update payload attempting to change `ownerId`.
7. **Immutable CreatedAt Mutation**: Update payload attempting to alter `createdAt`.
8. **Oversized String Poisoning**: Create payload with 2,000-character `title` (> 200 max).
9. **Path ID Poisoning**: Creating `/records/bad$id..with..dots` violating `isValidId`.
10. **Invalid Status Enum**: Updating `status` to `"deleted_by_hacker"`.
11. **Terminal State Bypass**: Non-admin updating an `archived` record.
12. **Blanket List Query**: Non-admin running an unscoped `collection(db, 'records')` query without `where('ownerId', '==', uid)`.
