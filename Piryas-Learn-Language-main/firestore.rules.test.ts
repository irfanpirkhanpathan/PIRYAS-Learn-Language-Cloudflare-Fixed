import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Static & Structural Adversarial Verification for PIRYAS firestore.rules
 * Validates that all Dirty Dozen attack surfaces and Section 18 invariants
 * are strictly enforced in the deployed rules file.
 */
const rulesPath = path.join(process.cwd(), 'firestore.rules');
const rulesText = fs.readFileSync(rulesPath, 'utf8');

// 1. Default-deny catch-all safety net
assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);

// 2. Owners cannot self-grant subscription plans on profile creation
assert.match(rulesText, /incoming\(\)\.subscriptionPlan == 'free'/);
assert.match(rulesText, /incoming\(\)\.subscriptionStatus == 'inactive'/);
assert.match(rulesText, /\!\('unlimitedHints' in incoming\(\)\) \|\| incoming\(\)\.unlimitedHints == false/);

// 3. Owners cannot escalate subscriptionPlan, subscriptionStatus, or unlimitedHints on profile update
const userUpdateBlock = rulesText.slice(
  rulesText.indexOf('match /users/{userId}'),
  rulesText.indexOf('match /languageProgress/{langCode}')
);
assert.doesNotMatch(
  userUpdateBlock,
  /affectedKeys\(\)\.hasOnly\(\[\s*'subscriptionPlan'/,
  'Owner update must NOT contain client subscriptionPlan self-escalation branch'
);
const ownerUpdateMatch = userUpdateBlock.match(/!?\('isBlocked' in existing\(\) && existing\(\)\.isBlocked == true\)\s*&& incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/);
assert.ok(ownerUpdateMatch, 'Owner update affectedKeys whitelist must exist');
assert.doesNotMatch(ownerUpdateMatch[1], /'unlimitedHints'/, 'Owner cannot update unlimitedHints');
assert.doesNotMatch(ownerUpdateMatch[1], /'subscriptionPlan'/, 'Owner cannot update subscriptionPlan');
assert.doesNotMatch(ownerUpdateMatch[1], /'subscriptionStatus'/, 'Owner cannot update subscriptionStatus');

// 4. Owners can delete their own languageProgress subcollection docs
const langProgressBlock = rulesText.slice(
  rulesText.indexOf('match /languageProgress/{langCode}'),
  rulesText.indexOf('match /purchases/{purchaseId}')
);
assert.match(langProgressBlock, /allow delete:\s*if isValidId\(userId\)\s*&& isValidId\(langCode\)\s*&& isVerifiedUser\(\)\s*&& isOwner\(userId\);/);

// 5. Purchases receipts cannot be created/forged by regular clients; only Admin
const purchasesBlock = rulesText.slice(
  rulesText.indexOf('match /purchases/{purchaseId}'),
  rulesText.indexOf('// 2. Exclusive Admin Registry')
);
assert.match(purchasesBlock, /allow create:\s*if isValidId\(userId\)\s*&& isValidId\(purchaseId\)\s*&& isAdmin\(\)/);
assert.doesNotMatch(purchasesBlock, /allow create:[^;]*isOwner\(userId\)/, 'Regular client must not create purchase receipts');
assert.match(purchasesBlock, /allow update: if false;/);
assert.match(purchasesBlock, /allow delete: if false;/);

// 6. Sensitive admin collections strictly isolated
assert.match(rulesText, /match \/adminTransactions\/\{txId\}[\s\S]*allow get:\s*if isValidId\(txId\) && isAdmin\(\);[\s\S]*allow list:\s*if isAdmin\(\);/);

console.log('firestore.rules static & adversarial invariant verification passed.');
