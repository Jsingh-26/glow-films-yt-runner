# glow-films-yt-runner

Code only. A daily GitHub Action downloads YouTube Reporting API files (read-only scope `yt-analytics.readonly`)
and saves them in a separate private data repo. Credentials live only in this repo's Actions secrets.
One-time sign-in per channel: `node scripts/auth.js --client <client json> --name <channel key> --negative <another channel id>`.
