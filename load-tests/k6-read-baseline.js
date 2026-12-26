import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

// Guardrail: this first baseline is intentionally staging-only and read-only.
const baseUrl = (__ENV.BASE_URL || '').replace(/\/$/, '');
const targetEnv = __ENV.TARGET_ENV || '';
const approved = __ENV.LOAD_TEST_APPROVED || '';
const token = __ENV.FUASK_TEST_BEARER_TOKEN || '';

if (!baseUrl) throw new Error('Set BASE_URL to the dedicated staging API URL.');
if (targetEnv !== 'staging') throw new Error('This script only permits TARGET_ENV=staging.');
if (approved !== 'YES') throw new Error('Set LOAD_TEST_APPROVED=YES after the staging test window is approved.');
if (!/^https:\/\//i.test(baseUrl)) throw new Error('BASE_URL must use HTTPS.');
if (/emiyjay\.com\.ng|api\.emiyjay\.com\.ng/i.test(baseUrl)) {
  throw new Error('Production FUASK Connect hostnames are blocked by this script.');
}
if (!token) throw new Error('Set FUASK_TEST_BEARER_TOKEN to a staging-only test account token.');

const unexpectedThrottle = new Counter('unexpected_429_responses');

export const options = {
  scenarios: {
    authenticated_read_baseline: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: '30s', target: 1 },
        { duration: '60s', target: 2 },
        { duration: '30s', target: 3 },
        { duration: '30s', target: 0 },
      ],
      gracefulRampDown: '10s',
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<1500', 'p(99)<3000'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
    unexpected_429_responses: ['count==0'],
  },
};

export function setup() {
  const response = http.get(baseUrl + '/', { tags: { endpoint: 'health' } });
  check(response, {
    'staging API health returns 200': (r) => r.status === 200,
    'health response identifies FUASK Connect': (r) => {
      try { return r.json('success') === true; } catch (_) { return false; }
    },
  });
  if (response.status !== 200) {
    throw new Error('Staging health check failed; no load will be generated.');
  }
  return { startedAt: new Date().toISOString() };
}

export default function () {
  const response = http.get(baseUrl + '/api/announcements', {
    headers: { Authorization: `Bearer ${token}` },
    tags: { endpoint: 'announcements_read' },
    timeout: '10s',
  });

  if (response.status === 429) unexpectedThrottle.add(1);
  check(response, {
    'announcements endpoint returns 200': (r) => r.status === 200,
    'response is JSON': (r) => (r.headers['Content-Type'] || '').includes('application/json'),
  });

  // Think time keeps this baseline below an intentionally aggressive request rate.
  sleep(5);
}
