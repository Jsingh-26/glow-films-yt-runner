// One-time local sign-in. Read-only scope. Never prints tokens.
// usage: node scripts/auth.js --client <client_secret.json> --name glowfilms --negative <other channel id>
const http = require('http'), crypto = require('crypto'), fs = require('fs'), cp = require('child_process');
const arg = (k) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
const REPO = arg('repo') || 'Jsingh-26/glow-films-yt-runner';
const SCOPE = 'https://www.googleapis.com/auth/yt-analytics.readonly';
const cfg = JSON.parse(fs.readFileSync(arg('client'), 'utf8'));
const c = cfg.installed || cfg.web;
const ch = JSON.parse(fs.readFileSync(__dirname + '/../channels.json', 'utf8'))[arg('name')];
if (!c || !ch) { console.error('bad client file or channel name'); process.exit(1); }
const verifier = crypto.randomBytes(32).toString('base64url');
const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
const state = crypto.randomBytes(16).toString('hex');
const setSecret = (name, value) => {
  const r = cp.spawnSync('gh', ['secret', 'set', name, '--repo', REPO], { input: value, encoding: 'utf8' });
  if (r.status !== 0) { console.error('gh secret set failed for', name); process.exit(1); }
  console.log('stored secret', name);
};
const ymd = (d) => d.toISOString().slice(0, 10);
const probe = async (tok, id) => {
  const end = new Date(), start = new Date(end - 7 * 864e5);
  const u = `https://youtubeanalytics.googleapis.com/v2/reports?ids=channel==${id}&startDate=${ymd(start)}&endDate=${ymd(end)}&metrics=views`;
  return (await fetch(u, { headers: { Authorization: 'Bearer ' + tok } })).status;
};
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname !== '/') { res.end(); return; }
  const code = u.searchParams.get('code');
  if (u.searchParams.get('state') !== state || !code) { res.end('rejected'); console.error('state/code problem:', u.searchParams.get('error')); process.exit(1); }
  res.end('Done. You can close this tab.');
  const redirect = `http://127.0.0.1:${server.address().port}`;
  const t = await (await fetch('https://oauth2.googleapis.com/token', { method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: c.client_id, client_secret: c.client_secret, redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: verifier }) })).json();
  if (!t.refresh_token) { console.error('no refresh token returned:', t.error || ''); process.exit(1); }
  if (t.scope !== SCOPE) { console.error('unexpected scope granted:', t.scope); process.exit(1); }
  const pos = await probe(t.access_token, ch.channelId), neg = await probe(t.access_token, arg('negative'));
  console.log('analytics probe target channel ->', pos, '; other channel ->', neg);
  if (pos !== 200 || neg === 200) { console.error('channel check failed; nothing stored'); process.exit(1); }
  setSecret('YT_CLIENT_ID', c.client_id); setSecret('YT_CLIENT_SECRET', c.client_secret); setSecret(ch.secret, t.refresh_token);
  console.log('OK: connection is for', ch.channelId); process.exit(0);
});
server.listen(0, '127.0.0.1', () => {
  const redirect = `http://127.0.0.1:${server.address().port}`;
  const q = new URLSearchParams({ client_id: c.client_id, redirect_uri: redirect, response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'consent', state, code_challenge: challenge, code_challenge_method: 'S256' });
  console.log('OPEN THIS URL:', 'https://accounts.google.com/o/oauth2/v2/auth?' + q);
});
