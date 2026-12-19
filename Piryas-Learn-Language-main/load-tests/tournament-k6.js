/**
 * PIRYAS Automated 48h Tournament k6 Load & Stress Test Suite
 *
 * Supports parameterized concurrency tiers:
 *   K6_TIER=1k    -> 1,000 VUs
 *   K6_TIER=10k   -> 10,000 VUs
 *   K6_TIER=50k   -> 50,000 VUs
 *   K6_TIER=100k  -> 100,000 VUs (requires distributed k6-operator across cloud workers)
 *
 * Example run (1k local/staging smoke):
 *   K6_TIER=1k PIRYAS_STAGING_URL=https://your-staging-url.run.app k6 run load-tests/tournament-k6.js
 */
import http from 'k6/http';
import { check, sleep } from 'k6';

const TIER = (__ENV.K6_TIER || '1k').toLowerCase();
const TIER_TARGETS = {
  '1k': 1000,
  '10k': 10000,
  '50k': 50000,
  '100k': 100000,
};
const peakVus = TIER_TARGETS[TIER] || 1000;
const baseUrl = __ENV.PIRYAS_STAGING_URL || 'http://127.0.0.1:3000';

export const options = {
  stages: [
    { duration: '1m', target: Math.max(10, Math.round(peakVus * 0.1)) },
    { duration: '2m', target: Math.max(50, Math.round(peakVus * 0.5)) },
    { duration: '3m', target: peakVus },
    { duration: '2m', target: peakVus },
    { duration: '1m', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<350', 'p(99)<800'],
  },
};

export default function () {
  const baseHeaders = { 'Content-Type': 'application/json' };

  // Randomized 0-2.5s start jitter prevents synchronized thundering-herd spikes at round open
  sleep(Math.random() * 2.5);

  // 0. Provision authenticated CSPRNG learner Bearer token
  const authRes = http.post(
    `${baseUrl}/api/auth/register-anonymous`,
    JSON.stringify({ displayName: `Runner ${__VU}_${__ITER}` }),
    { headers: baseHeaders }
  );
  const authOk = check(authRes, {
    'POST /auth/register-anonymous 200/201': (r) => r.status === 200 || r.status === 201,
  });
  if (!authOk) {
    sleep(1);
    return;
  }
  const authJson = authRes.json();
  const vuId = authJson.uid;
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${authJson.accessToken}`,
  };

  // 1. Fetch active 48h/12h tournament status
  const currentRes = http.get(`${baseUrl}/api/tournaments/current?uid=${encodeURIComponent(vuId)}`, {
    headers,
  });
  check(currentRes, {
    'GET /current status 200': (r) => r.status === 200,
  });

  // 2. Register for Free/Diamond tournament round
  const enterRes = http.post(
    `${baseUrl}/api/tournaments/enter`,
    JSON.stringify({
      uid: vuId,
      displayName: `Runner ${__VU}`,
      knownLanguage: 'en',
      targetLanguage: 'es',
      paidConsent: false,
      proctoringMode: 'standard_accessible',
    }),
    { headers }
  );
  check(enterRes, {
    'POST /enter ok': (r) => r.status === 200 || r.status === 201,
  });

  // 3. Start personalized 30-question exam
  const startRes = http.post(
    `${baseUrl}/api/tournaments/start`,
    JSON.stringify({
      uid: vuId,
      knownLanguage: 'en',
      targetLanguage: 'es',
      proctoringMode: 'standard_accessible',
    }),
    { headers }
  );
  const startOk = check(startRes, {
    'POST /start 200': (r) => r.status === 200,
  });

  if (!startOk) {
    sleep(1);
    return;
  }

  let parsed = {};
  try {
    parsed = startRes.json();
  } catch {
    parsed = {};
  }
  const questions = Array.isArray(parsed.questions) ? parsed.questions : [];
  const attemptId = parsed.attemptId || '';

  // 4. Incremental autosave sample (simulate first 3 answers with realistic pacing >400ms)
  for (let i = 0; i < Math.min(3, questions.length); i++) {
    const q = questions[i];
    const sampleAns = Array.isArray(q.options) && q.options.length > 0 ? q.options[0] : 'test';
    const saveRes = http.post(
      `${baseUrl}/api/tournaments/save-answer`,
      JSON.stringify({
        uid: vuId,
        attemptId,
        questionId: q.id,
        answer: sampleAns,
      }),
      { headers }
    );
    check(saveRes, { 'POST /save-answer 200': (r) => r.status === 200 });
    sleep(0.5);
  }
}
