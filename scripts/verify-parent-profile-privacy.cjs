const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function read(...parts) {
  const filePath = path.join(__dirname, '..', ...parts);
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
}

const profilePage = read('src', 'app', '(parent)', 'my-profile', 'page.tsx');
const uploader = read('src', 'components', 'parent', 'parent-id-card-uploader.tsx');
const userTypes = read('src', 'types', 'firestore.ts');
const exportRoute = read('src', 'app', 'api', 'me', 'export', 'route.ts');
const d1Pdpa = read('src', 'lib', 'auth', 'd1-pdpa.ts');
const studentPhotoRoute = read('src', 'app', 'api', 'students', '[id]', 'photo', 'route.ts');
const teacherDocuments = read('src', 'lib', 'catalog', 'teacher-documents.ts');
const workerConfig = read('cloudflare.config.ts');

// ── 1. Parent profile page stays owner-scoped on D1 ─────────────────────────
assert.match(profilePage, /requireSessionUser\(\)/,
  'parent profile page must require a verified session');
assert.match(profilePage, /if \(session\.role !== 'parent'\) redirect\('\/dashboard'\)/,
  'parent profile page must restrict access to parent accounts');
assert.match(profilePage, /FROM accounts WHERE id = \?/,
  'parent profile query must read only the signed-in account row');
assert.match(profilePage, /WHERE id = \? AND role = \\'parent\\'/,
  'parent profile updates must stay scoped to the caller parent account');
assert.doesNotMatch(profilePage, /getDownloadURL/,
  'parent profile page must not expose Firebase download URLs');

// ── 2. Legacy parent ID card uploader stays disabled with no public URL ─────
assert.match(uploader, /name="id_card_path"/,
  'legacy parent ID card uploader must model private path field only');
assert.match(uploader, /const authMismatch = authReady && authUid !== uid/,
  'legacy parent ID card uploader must preserve owner mismatch guard');
assert.match(uploader, /Firebase Storage ถูกปิดใช้งานแล้ว/,
  'legacy parent ID card uploader must keep Firebase Storage disabled');
assert.doesNotMatch(uploader, /getDownloadURL/,
  'parent ID card uploader must not expose public/download URLs');
assert.doesNotMatch(uploader, /uploadBytes|deleteObject/,
  'parent ID card uploader must not call Firebase Storage directly');
assert.match(userTypes, /address\?: string/,
  'user model must keep private address field typed');
assert.match(userTypes, /idCardPath\?: string/,
  'user model must keep private idCardPath field typed');

// ── 3. PDPA data export enforces parent-only D1 scope ───────────────────────
assert.match(exportRoute, /getSessionUser\(\)/,
  'PDPA export route must require an authenticated session');
assert.match(exportRoute, /session\.role !== 'parent'/,
  'PDPA export route must restrict access to parent role');
assert.match(d1Pdpa, /WHERE id = \? AND role = 'parent' AND disabled_at IS NULL/,
  'PDPA export must read only the active caller parent account');
assert.match(d1Pdpa, /FROM students WHERE parent_id = \?/,
  'PDPA export must scope students to parent_id');
assert.match(d1Pdpa, /FROM payments WHERE parent_id = \?/,
  'PDPA export must scope payments to parent_id');
assert.doesNotMatch(d1Pdpa, /platform_fee|teacher_net|slip_object_key/,
  'PDPA parent export must not leak internal fee fields or private R2 object keys');

// ── 4. Private R2 & D1 ownership guards (replaces storage.rules) ────────────
assert.match(workerConfig, /DB:\s*bindings\.d1\(/,
  'database access must stay behind the server-only D1 binding');
assert.match(workerConfig, /PRIVATE_FILES:\s*bindings\.r2\(/,
  'private uploaded files must stay in the dedicated R2 binding');

assert.match(studentPhotoRoute, /getSessionUser\(\)/,
  'student photo route must require an authenticated session');
assert.match(studentPhotoRoute, /request\.headers\.get\('Origin'\) !== new URL\(request\.url\)\.origin/,
  'student photo mutations must enforce same-origin requests');
assert.match(studentPhotoRoute, /session\?\.role !== 'parent'/,
  'student photo upload/delete must be restricted to parents');
assert.match(studentPhotoRoute, /WHERE s\.id = \? AND s\.parent_id = \?/,
  'student photo upload/delete must verify parent ownership in D1');
assert.match(studentPhotoRoute, /row\.parentId === session\.uid/,
  'student photo read must restrict parent access to the owning parent');
assert.match(studentPhotoRoute, /canD1TeacherViewStudentPhoto/,
  'student photo read must gate teacher access through canD1TeacherViewStudentPhoto');
assert.match(studentPhotoRoute, /isValidStudentPhotoPath\(photoPath, studentId\)/,
  'student photo delete must validate the scoped R2 path prefix');
assert.match(studentPhotoRoute, /isValidStudentPhotoPath\(row\.photoPath, studentId\)/,
  'student photo read must validate the scoped R2 path prefix');
assert.match(studentPhotoRoute, /'Cache-Control': 'private, no-store'/,
  'student photos must be served privately with no-store');
assert.match(studentPhotoRoute, /'X-Content-Type-Options': 'nosniff'/,
  'student photos must set X-Content-Type-Options: nosniff');

assert.match(teacherDocuments, /if \(session\?\.role !== 'teacher'\) return 403/,
  'teacher KYC document upload must be restricted to teachers');
assert.match(teacherDocuments, /if \(session\?\.role !== 'admin'\)/,
  'teacher KYC document read must be restricted to admins');
assert.match(teacherDocuments, /'Cache-Control': 'private, no-store'/,
  'KYC documents must be served privately with no-store');

console.log('Parent profile privacy D1/R2 check passed');
