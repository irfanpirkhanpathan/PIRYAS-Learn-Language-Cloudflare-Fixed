export interface LearnerExportPayload {
  displayName: string;
  activeLanguage: string;
  knownLanguage: string;
  xp: number;
  streak: number;
  diamonds: number;
  masteredCardsCount: number;
  badges: string[];
  completedLessonsCount: number;
  completedPathsCount: number;
  completedPathIds: string[];
  completedQuizIds: string[];
  subscriptionPlan: string;
  subscriptionStatus: string;
  exportedAtIso: string;
}

function escapeCsvCell(value: unknown): string {
  const s = String(value ?? '');
  return `"${s.replace(/"/g, '""')}"`;
}

export function buildCleanProgressCsv(data: LearnerExportPayload): string {
  const lines: string[] = [];
  lines.push(['Field', 'Value'].map(escapeCsvCell).join(','));
  lines.push(['Learner Name', data.displayName].map(escapeCsvCell).join(','));
  lines.push(['Learning Language', data.activeLanguage].map(escapeCsvCell).join(','));
  lines.push(['Known Language', data.knownLanguage].map(escapeCsvCell).join(','));
  lines.push(['Total XP', data.xp].map(escapeCsvCell).join(','));
  lines.push(['Daily Streak (Days)', data.streak].map(escapeCsvCell).join(','));
  lines.push(['Diamonds', data.diamonds].map(escapeCsvCell).join(','));
  lines.push(['Mastered Flashcards', data.masteredCardsCount].map(escapeCsvCell).join(','));
  lines.push(['Completed Guided Paths', data.completedPathsCount].map(escapeCsvCell).join(','));
  lines.push(['Completed Lessons', data.completedLessonsCount].map(escapeCsvCell).join(','));
  lines.push(['Plan Tier', data.subscriptionPlan].map(escapeCsvCell).join(','));
  lines.push(['Plan Status', data.subscriptionStatus].map(escapeCsvCell).join(','));
  lines.push(['Earned Badges', data.badges.join(' | ') || 'None yet'].map(escapeCsvCell).join(','));
  lines.push(['Completed Path IDs', data.completedPathIds.join(' | ') || 'None yet'].map(escapeCsvCell).join(','));
  lines.push(['Completed Quiz IDs', data.completedQuizIds.join(' | ') || 'None yet'].map(escapeCsvCell).join(','));
  lines.push(['Exported At (UTC)', data.exportedAtIso].map(escapeCsvCell).join(','));

  // UTF-8 BOM + CRLF for Excel / Google Sheets compatibility
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function escapePdfText(input: string): string {
  // Replace non-ASCII characters safely with '?' if outside basic Latin-1 printable range,
  // and escape PDF string delimiters.
  const asciiSafe = input.replace(/[^\x20-\x7E]/g, ' ');
  return asciiSafe
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapTextLines(text: string, maxLen = 78): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const out: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxLen) {
      current += ` ${word}`;
    } else {
      out.push(current);
      current = word;
    }
  }
  if (current) out.push(current);
  return out;
}

export function buildCleanProgressPdf(data: LearnerExportPayload): Buffer {
  const lines: string[] = [
    'PIRYAS - LEARNER PROGRESS REPORT',
    '================================================================',
    `Learner Name      : ${data.displayName}`,
    `Learning Language : ${data.activeLanguage} (from ${data.knownLanguage})`,
    `Exported At       : ${data.exportedAtIso}`,
    `Subscription Plan : ${data.subscriptionPlan.toUpperCase()} (${data.subscriptionStatus})`,
    '',
    'LEARNING SUMMARY',
    '----------------------------------------------------------------',
    `Total XP                  : ${data.xp}`,
    `Daily Streak              : ${data.streak} day(s)`,
    `Diamonds                  : ${data.diamonds}`,
    `Mastered Flashcards       : ${data.masteredCardsCount}`,
    `Completed Guided Paths    : ${data.completedPathsCount}`,
    `Completed Practice Sets   : ${data.completedLessonsCount}`,
    '',
    'EARNED BADGES',
    '----------------------------------------------------------------',
    ...wrapTextLines(data.badges.length > 0 ? data.badges.join(', ') : 'No badges unlocked yet.'),
    '',
    'COMPLETED GUIDED PATHS',
    '----------------------------------------------------------------',
    ...wrapTextLines(
      data.completedPathIds.length > 0
        ? data.completedPathIds.slice(0, 60).join(', ')
        : 'No guided paths completed yet.'
    ),
    '',
    'COMPLETED QUIZZES / CHALLENGES',
    '----------------------------------------------------------------',
    ...wrapTextLines(
      data.completedQuizIds.length > 0
        ? data.completedQuizIds.slice(0, 60).join(', ')
        : 'No challenge quizzes completed yet.'
    ),
  ];

  // Build single-page valid PDF 1.4 document with Helvetica & Courier-like clean layout
  const maxVisibleLines = lines.slice(0, 46);
  const contentOps: string[] = ['BT', '/F1 10.5 Tf', '50 755 Td', '14 TL'];
  maxVisibleLines.forEach((line, idx) => {
    const escaped = escapePdfText(line);
    if (idx === 0) {
      contentOps.push(`(${escaped}) Tj`);
    } else {
      contentOps.push(`T* (${escaped}) Tj`);
    }
  });
  contentOps.push('ET');
  const streamBody = contentOps.join('\n');
  const streamLen = Buffer.byteLength(streamBody, 'utf8');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${streamLen} >>\nstream\n${streamBody}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
}
