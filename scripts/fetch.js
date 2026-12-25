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
// YouTube allows about 60 downloads a minute: on a 429, wait a minute and try again, three times at most.
const get = async (u, t) => {
  for (let i = 0; ; i++) {
    const r = await fetch(u, { headers: { Authorization: 'Bearer ' + t } });
    if (r.ok) return r;
    if (r.status !== 429 || i === 3) throw new Error(`${r.status} ${u.split('?')[0]}`);
    console.log('speed limit, waiting a minute'); await new Promise((ok) => setTimeout(ok, 62000));
  }
};
// Watch time, subscribers and hold per channel, straight from the Analytics API. Saves to the private data repo.
// The logs of this public repo are open to everyone: never print a number from here.
const AN = 'https://youtubeanalytics.googleapis.com/v2/reports';
const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const summary = async (name, id, t) => {
  const out = { channelId: id, made: new Date().toISOString(), from: day(365), to: day(0), errors: [] };
  const q = async (key, p) => {
    const r = await fetch(`${AN}?${new URLSearchParams({ ids: `channel==${id}`, startDate: day(365), endDate: day(0), ...p })}`, { headers: { Authorization: 'Bearer ' + t } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const why = `${key}: ${r.status} ${j.error?.errors?.[0]?.reason || ''}`; out.errors.push(why); console.log(name, 'summary part failed,', why); return null; }
    const h = (j.columnHeaders || []).map((c) => c.name);
    return (j.rows || []).map((row) => Object.fromEntries(row.map((v, i) => [h[i], v])));
  };
  const base = 'views,engagedViews,estimatedMinutesWatched';
  out.totals = await q('totals', { metrics: base + ',subscribersGained,subscribersLost,likes,comments' });
  out.byType = await q('byType', { metrics: base, dimensions: 'creatorContentType' });
  out.last10Days = await q('last10Days', { metrics: base + ',subscribersGained,subscribersLost', startDate: day(10) });
  out.traffic = await q('traffic', { metrics: 'views,estimatedMinutesWatched', dimensions: 'insightTrafficSourceType', sort: '-views' });
  out.videos = await q('videos', { metrics: base + ',averageViewDuration,averageViewPercentage,subscribersGained', dimensions: 'video', sort: '-estimatedMinutesWatched', maxResults: '50' });
  out.impressions = await q('impressions', { metrics: 'videoThumbnailImpressions,videoThumbnailImpressionsClickRate', dimensions: 'video', sort: '-videoThumbnailImpressions', maxResults: '50' });
  out.hold = {};
  for (const v of (out.videos || []).slice(0, 8)) out.hold[v.video] = await q('hold', { metrics: 'audienceWatchRatio,relativeRetentionPerformance', dimensions: 'elapsedVideoTimeRatio', filters: `video==${v.video}` });
  const dir = path.join(process.env.DATA_ROOT || 'data', name); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(out, null, 1) + '\n');
  console.log(name, 'summary saved, parts failed:', out.errors.length);
};
(async () => {
  for (const [name, ch] of Object.entries(chans)) {
    const refresh = process.env[ch.secret];
    if (!refresh) { console.log('skip', name, '(no secret yet)'); continue; }
    const t = await token(refresh);
    await summary(name, ch.channelId, t).catch((e) => console.log(name, 'summary failed:', e.message));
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
      console.log(name, rt, 'reports listed:', reports.length, 'for channel', (reports[0]?.downloadUrl || '').match(/CHANNEL\/([\w-]+)/)?.[1] || '?');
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
