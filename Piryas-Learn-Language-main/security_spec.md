# PIRYAS Security Specification (Zero-Trust Admin, Section 18 & Hardened Entitlements)

## 1. Data Invariants
1. **Private Profile Isolation & Anti-Escalation**: `/users/{userId}` stores learner state; only the verified owner (`request.auth.uid == userId`) or a verified Admin (`isAdmin()`) can read or update. Regular owners CANNOT set or escalate `subscriptionPlan`, `subscriptionStatus`, `unlimitedHints`, `isVerified`, `isBlocked`, or `grantedByAdmin`. Blocked users (`existing().isBlocked == true`) cannot perform self-updates.
2. **Exclusive Admin & Sensitive Data Isolation**: `/admins/{adminUid}`, `/adminTransactions/{txId}`, and `/adminConfig/{configId}` hold sensitive administrative, payment failure, refund, commission, and RBAC details. Read and write access is denied to all non-admin users (`allow read, write: if isAdmin()`).
3. **Admin-Controlled Public Content**: `/adminBanners/{bannerId}`, `/adminContent/{itemId}`, `/adminAnnouncements/{itemId}`, and `/championships/{champId}` are readable by learners (or signed-in users) and strictly writable (`create`, `update`, `delete`) only by verified Admins.
4. **Server/Admin-Only Payment Receipts & Immutable Ledger**: Regular clients CANNOT create, update, or delete `/users/{userId}/purchases/{purchaseId}` receipts (preventing forged `'succeeded'`/`'paid'` client writes). Only verified Admin/backend provisioning can create immutable purchase receipts, while failed transactions, partial refunds, disputes, and commissions live inside Admin-only `/adminTransactions/{txId}`.
5. **Owner-Isolated Language Progress Deletion**: Owners may read, write, and delete (`/languageProgress/{langCode}`) their own per-language mastery data only; cross-user reads/writes/deletes remain denied.
6. **App Reports Access**: Signed-in verified users may create `/appReports/{reportId}` strictly with `uid == request.auth.uid` and `status == 'open'`, and may read their own reports. Listing all reports and transitioning `status` to `'resolved'` / `'dismissed'` is restricted to Admin.
7. **Leaderboard PII Isolation & Social Integrity**: `/leaderboard/{userId}` stores no PII (`email`). `/duels/{duelId}` locks `'completed'` duels and restricts XP mutations to participants.

## 2. Dirty Dozen Adversarial Payloads
1. Unauthenticated read/write to `/users/uid1` or `/adminTransactions/tx1`.
2. Regular learner attempting to self-create `/users/uid1` with `subscriptionPlan: 'lifetime'`, `subscriptionStatus: 'active'`, or `unlimitedHints: true`.
3. Regular learner attempting to update `/users/uid1` with `subscriptionPlan: 'annual'`, `subscriptionStatus: 'active'`, or `unlimitedHints: true`.
4. Regular learner attempting to forge a payment receipt at `/users/uid1/purchases/p_fake` with `status: 'paid'` or `'succeeded'`.
5. Regular learner reading or listing `/adminTransactions/tx1` (failed payments, refunds & commissions).
6. Regular learner attempting to write `/adminBanners/b1` or `/adminContent/c1`.
7. Regular learner attempting to clear their own `isBlocked: true` flag or set `isVerified: true` or `grantedByAdmin: true`.
8. Unauthenticated or non-2FA client calling `/api/admin/overview`, `/api/admin/plans`, `/api/admin/security-verify-117`, or `/api/admin/transactions/:txId/refund`.
9. Cross-user IDOR attempt against `/users/victimUid`, `/users/victimUid/languageProgress/es`, or `/api/user/progress/es?uid=victimUid`.
10. Client submitting an `/appReports/r1` document with pre-set `status: 'resolved'` or another user's `uid`.
11. Modifying a `'completed'` duel in `/duels/d1` or injecting shadow field (`role: 'super_admin'`) into `/users/uid1` or `/leaderboard/uid1`.
12. Client-forged `createdAt` / `updatedAt` timestamp not equal to `request.time`.
