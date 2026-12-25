// Read-only YouTube Data API look-ups. Public repo: log only counts and status codes, never request or response content.
const fs = require('fs');
const path = require('path');

const KEY = process.env.YT_LOOKUP_KEY;
const ROOT = process.env.DATA_ROOT || 'data-repo';
const NAME = (process.env.LOOKUP_NAME || 'lookup').replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 40) || 'lookup';
// Quota (per Google, Dec 2026): search.list has its own bucket of 100 calls/day; videos and channels cost 1 unit of the shared 10,000/day.
const ENDPOINTS = ['search', 'videos', 'channels'];

function fail(msg) { console.error('lookup failed: ' + msg); process.exit(1); }

if (!KEY) fail('YT_LOOKUP_KEY is not set');
let requests;
try { requests = JSON.parse(process.env.LOOKUP_REQUESTS || ''); } catch { fail('requests is not valid JSON'); }
if (!Array.isArray(requests) || requests.length === 0) fail('requests must be a non-empty JSON array');
if (requests.length > 25) fail('at most 25 requests per run');

const searches = requests.filter(r => r && r.endpoint === 'search').length;
const units = requests.filter(r => r && r.endpoint !== 'search').length;
if (searches > 10) fail('at most 10 searches per run (the project has 100 a day)');

(async () => {
  const results = [];
  let failed = 0;
  for (const [i, r] of requests.entries()) {
    if (!r || !ENDPOINTS.includes(r.endpoint)) fail('request ' + i + ': endpoint must be search, videos or channels');
    if (!r.params || typeof r.params !== 'object' || Array.isArray(r.params)) fail('request ' + i + ': params must be an object');
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(r.params)) {
      if (k.toLowerCase() === 'key' || k.toLowerCase() === 'access_token') fail('request ' + i + ': do not pass ' + k);
      q.set(k, String(v));
    }
    q.set('key', KEY);
    const res = await fetch('https://www.googleapis.com/youtube/v3/' + r.endpoint + '?' + q.toString());
    let body;
    try { body = await res.json(); } catch { body = { error: 'response was not JSON' }; }
    if (!res.ok) failed++;
    console.log('request ' + i + ' ' + r.endpoint + ': HTTP ' + res.status);
    results.push({ request: r, status: res.status, response: body });
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(ROOT, 'lookups');
  fs.mkdirSync(dir, { recursive: true });
  const file = stamp + '-' + NAME + '.json';
  fs.writeFileSync(path.join(dir, file), JSON.stringify({ ran_at: new Date().toISOString(), search_calls: searches, other_units: units, results }, null, 2));
  console.log('saved lookups/' + file + ' (' + results.length + ' results, ' + searches + ' searches, ' + units + ' other units, ' + failed + ' failed)');
  if (failed) process.exitCode = 1;
})().catch(() => fail('network error'));
