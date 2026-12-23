// Runs in GitHub Actions. Ensures report jobs exist, downloads new report files. Never prints secrets.
const fs = require('fs'), path = require('path');
const chans = JSON.parse(fs.readFileSync(__dirname + '/../channels.json', 'utf8'));
const API = 'https://youtubereporting.googleapis.com/v1';
const token = async (refresh) => {
  const r = await (await fetch('https://oauth2.googleapis.com/token', { method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: process.env.YT_CLIENT_ID, client_secret: process.env.YT_CLIENT_SECRET, refresh_token: refresh, grant_type: 'refresh_token' }) })).json();
  if (!r.access_token) throw new Error('token refresh failed: ' + (r.error || ''));
  return r.access_token;
};
const get = async (u, t) => { const r = await fetch(u, { headers: { Authorization: 'Bearer ' + t } }); if (!r.ok) throw new Error(`${r.status} ${u.split('?')[0]}`); return r; };
(async () => {
  for (const [name, ch] of Object.entries(chans)) {
    const refresh = process.env[ch.secret];
    if (!refresh) { console.log('skip', name, '(no secret yet)'); continue; }
    const t = await token(refresh);
    const types = (await (await get(`${API}/reportTypes`, t)).json()).reportTypes || [];
    console.log(name, 'available report types:', types.map((x) => x.id).join(', '));
    let jobs = (await (await get(`${API}/jobs`, t)).json()).jobs || [];
    for (const rt of ch.reportTypes) {
      if (!types.some((x) => x.id === rt)) { console.error('report type not offered:', rt); process.exitCode = 1; continue; }
      let job = jobs.find((j) => j.reportTypeId === rt);
      if (!job) {
        const r = await fetch(`${API}/jobs`, { method: 'POST', headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: JSON.stringify({ reportTypeId: rt, name: `${name} ${rt}` }) });
        if (!r.ok) throw new Error('create job failed ' + r.status);
        job = await r.json(); console.log('created job', job.id, rt);
      } else console.log('job exists', job.id, rt);
      const reports = []; let pt = '';
      do { const j = await (await get(`${API}/jobs/${job.id}/reports?pageSize=100${pt ? '&pageToken=' + encodeURIComponent(pt) : ''}`, t)).json(); reports.push(...(j.reports || [])); pt = j.nextPageToken || ''; } while (pt);
      console.log(name, rt, 'reports listed:', reports.length);
      const dir = path.join(process.env.DATA_ROOT || 'data', name, rt); fs.mkdirSync(dir, { recursive: true });
      for (const rep of reports) {
        if (fs.readdirSync(dir).some((n) => n.endsWith('_' + rep.id + '.csv'))) continue;
        const f = path.join(dir, `${rep.startTime.slice(0, 10)}_${rep.createTime.replace(/[-:]/g, '').slice(0, 13)}_${rep.id}.csv`);
        fs.writeFileSync(f, Buffer.from(await (await get(rep.downloadUrl, t)).arrayBuffer()));
        console.log('saved', f);
      }
      fs.writeFileSync(path.join(dir, '_job.txt'), `jobId=${job.id}\n`);
    }
  }
})().catch((e) => { console.error('ERROR', e.message); process.exit(1); });
