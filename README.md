<p align="center">
  <img src="docs/assets/banner.svg" alt="RepoRadar — a maintainer copilot for open source" width="100%">
</p>

<h1 align="center">RepoRadar</h1>

<p align="center">
  <a href="https://github.com/qweijiaq/RepoRadar/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/qweijiaq/RepoRadar/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/License-Apache--2.0-blue.svg"></a>
  <a href="package.json"><img alt="node" src="https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js&amp;logoColor=white"></a>
  <a href="package.json"><img alt="pnpm" src="https://img.shields.io/badge/pnpm-11.9-F69220?logo=pnpm&amp;logoColor=white"></a>
</p>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

> A maintainer copilot for open-source projects: start from a project you maintain, find libraries worth integrating, verify them in a sandbox, and keep the decision.

> **Self-hosted open source**: RepoRadar does not provide an official hosted service and does not host your data. You manage GitHub OAuth, Postgres, model keys and backups yourself.

<img src="docs/assets/landing.png" alt="RepoRadar landing page" width="860">

- **Who it is for**: developers maintaining one or two projects who need to decide whether the next library is worth integrating.
- **What it solves**: it replaces star-ranked lists with a project-first decision: what to add, why it fits, what the risk is, and what to do next.
- **How it is different**: it reads your project context and real dependencies, and can clone / install / build candidates in a Docker sandbox with logs kept as evidence.
- **How to run it**: Docker Compose self-hosting; repository data, GitHub tokens and model keys stay in your own database.

## At a glance

- **Integration suggestions**: pick a project you maintain; the AI finds libraries that fill real gaps and produces an implementation brief for Claude Code or Cursor.
- **Sandbox verification**: real clone / install / build in Docker, with diff, commands, duration and failure reasons. It never touches the remote repository.
- **Similar-project comparison**: compare direct competitors, target advantages, borrowable ideas and copy-paste risks.
- **Maintainer weekly**: health, dependency upgrades and issue/PR triage in one report, backed by real lockfiles, npm/PyPI/Go/crates.io and OSV.
- **Recommendation library**: every historical suggestion is grouped by repository with adopted, rejected and pending states.
- **Daily radar**: opportunity cards, hidden gems and a tool library as a secondary entry point.
- **Real-signal discovery**: reverse dependency matching ("shares N libraries with your project") and co-stargazer similarity ("shares K stargazers with M repos you starred"), both derived from GitHub data instead of model calls.

## How it compares

| | Ranking signal | Can verify builds | Self-hosted |
| --- | --- | --- | --- |
| **RepoRadar** | Your stars, subscriptions, maintained projects and feedback | Clone / install / build in a Docker sandbox; patch and dependency-upgrade checks | Yes |
| GitHub Explore / Trending | Global popularity and editorial picks | No | No |
| Trendshift | Star velocity and trends | No | No |
| daily.dev | Community posts and tags | No | No |

## Screenshots

| First run on `/feed` | Project intelligence page |
| --- | --- |
| <img src="docs/assets/feed-onboarding.png" alt="RepoRadar first-run feed" width="420"> | <img src="docs/assets/repo-page.png" alt="RepoRadar project page" width="420"> |

## Quick start

### Requirements

- Docker + Docker Compose
- A GitHub OAuth App for sign-in
- Recommended: `GITHUB_TOKEN`, to avoid GitHub Search rate limits and collection timeouts
- Optional: any OpenAI-compatible model key (without it, collection, lists and the basic radar still work)
- Local development also needs Node.js 22+ and pnpm 11.9+

### Docker

```bash
cp .env.example .env
# set AUTH_SECRET, ADMIN_LOGINS and SETUP_TOKEN
# also strongly recommended: GITHUB_TOKEN, to avoid Search rate limits and timeouts
docker compose up -d --build
curl -fsS http://localhost:3000/api/health
```

Open `http://localhost:3000/setup` to configure GitHub OAuth, then add a model API key in Settings. The radar works without a model key, but report generation does not.

Optional: seed demo data so the full UI is visible before collection has run:

```bash
docker compose --profile demo run --rm demo-seed
```

Check the background worker:

```bash
docker compose logs -f worker
```

### Promotion / demo-only site

If the site is only for promotion and a read-only demo, and you do not want visitors to create accounts on your instance:

```bash
RADAR_PROMO_MODE=1 RADAR_DEMO_MODE=1 docker compose --profile demo up -d --build
```

This mode:

- shows a "promotion site · read-only demo" banner on the homepage
- disables ordinary GitHub sign-in and keeps only the read-only `demo-radar` account for visitors
- does not create visitor accounts or store their GitHub tokens or personal settings
- sends suggestions, votes and the public roadmap to the external Feedback Desk service, not the RepoRadar database
- points visitors to self-hosting for real use

### External feedback desk

The homepage reads the desktop Feedback Desk service and renders suggestions and the public roadmap with the site's own UI:

```bash
cd ~/Desktop/feedback-desk
npm start
```

Configure the RepoRadar instance:

```env
FEEDBACK_DESK_URL=http://127.0.0.1:8787
FEEDBACK_DESK_PROJECT=repo-radar
```

The site fetches the Feedback Desk public API from the visitor's browser, so `FEEDBACK_DESK_URL` must be reachable from the browser (for example an HTTPS reverse proxy or tunnel), not just `127.0.0.1` on the server. The CSP `connect-src` is derived from this value.

Set `RADAR_PROMO_MODE=0` on the full instance that real users should use.

### Local development

```bash
docker compose up -d postgres
pnpm install
cp .env.example .env
cp apps/web/.env.local.example apps/web/.env.local
# set AUTH_SECRET; set AUTH_DEV_MODE=1 to skip GitHub OAuth locally
pnpm db:migrate
pnpm dev:web        # http://localhost:3000
```

Detailed setup, commands and environment variables are in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md). The detailed docs are currently in Chinese.

### Backup and upgrade

```bash
bash scripts/db-backup.sh
# after pulling code
docker compose up -d --build
```

Restore overwrites the current database and requires explicit confirmation:

```bash
CONFIRM=YES bash scripts/db-restore.sh backups/xxx.dump
```

## Documentation

| Document | Contents |
| --- | --- |
| [Features](docs/FEATURES.md) | Radar, integrations, comparisons, maintainer reports, library, MCP |
| [Scoring](docs/SCORING.md) | Score components, default weights, versions and evaluation |
| [Deployment](docs/DEPLOYMENT.md) | Docker Compose, Caddy/Nginx, TLS, backups |
| [Operations](docs/OPERATIONS.md) | Observability, GitHub scopes, notifications, quotas |
| [Development](docs/DEVELOPMENT.md) | CLI, environment variables, structure, tests, sandbox |
| [Roadmap](docs/ROADMAP.md) | Next-stage validation and product direction |

## Known limitations

- Early-stage project: interfaces and report formats will change.
- Self-hosted only: there is no official hosted account service. You can run a read-only promotion site with `RADAR_PROMO_MODE=1`; for real use, deploy your own full instance.
- AI features need your own model key and consume tokens.
- Sandbox verification executes untrusted build scripts; isolate the worker in production. Note that the default Compose setup mounts `docker.sock` into the worker, which is effectively root on the host — see the security notes in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
- Deleting repositories requires the separate `delete_repo` scope; RepoRadar never deletes anything automatically.
- GitHub Search API rate limits mean trend signals need a few days of collection.
- It does not auto-commit, push or open pull requests; patches and integration briefs need human review.

## Roadmap

Next up: v0.1 documentation and self-hosted reliability, more signal sources (HN / Reddit / steadier GitHub trends), and a team radar. RepoRadar does not plan to offer an official hosted service. See [docs/ROADMAP.md](docs/ROADMAP.md).

## License

Apache-2.0. See [LICENSE](LICENSE).
