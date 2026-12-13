<div align="center">

# Closebrief

**Financial close reporting for finance teams**

[![CI](https://github.com/Adityabeecha/Closebrief/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Adityabeecha/Closebrief/actions/workflows/ci.yml)
![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB)
![FastAPI](https://img.shields.io/badge/FastAPI-009688)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1)

[**Live demo**](https://closebrief.onrender.com/app?demo=1) ? [**Watch the walkthrough**](https://adityabeecha.github.io/Closebrief/) ? [Quickstart](#run-locally) ? [Deployment](DEPLOY.md)

</div>

Closebrief turns a financial export into a reviewed board pack. Python computes the variances, an optional writing assistant drafts commentary from the figures and team notes, and a reviewer approves the explanation before publication.

[![35-second captioned Closebrief tour showing how a finance team explains a variance](docs/tour.webp)](https://adityabeecha.github.io/Closebrief/)

**[Play the full walkthrough with sound ? 4 min 50 sec](https://adityabeecha.github.io/Closebrief/)** ? [Chapters and transcript](docs/walkthrough.md) ? [English captions](docs/closebrief-walkthrough.vtt)

The 35-second preview above loops silently. The full player has audio, captions and 29 chapters. Both videos use sample data and AI-generated narration.

## From variance to board pack

**1. Find the exception.** December operating expenses came in $97,000 under plan. Use the waterfall chart to trace changes in spending from one month to the next. Pinned metrics keep the latest values in view.

![December close overview with the expense waterfall and review priorities](docs/v4-overview.webp)

**2. Check the explanation.** The facilities team postponed an office refit until January. Review the figures and record the reason so a delay doesn?t get reported as a permanent saving.

![Operating Expenses review with actuals, plan, verified figures and the reason field](docs/v4-review.webp)

**3. Check the board pack.** Two of ten metrics have been approved. Return to the review queue to finish the remaining eight before presenting or exporting the report.

![December board pack with a warning about eight outstanding approvals](docs/v4-pack.webp)

## Features

| Workflow | What you can do |
| --- | --- |
| Import | Map CSV, Excel and trial balance files or sync Google Sheets, QuickBooks Online and Xero. |
| Analyze | Compare actuals to plan, inspect anomalies and trace price, volume and mix effects. |
| Explain | Request context from an owner, attach source notes and verify figures in a draft. |
| Review | Track edits, share sign-off links and lock completed periods. |
| Publish | Export board packs, slides and Excel workpapers or send a leadership digest. |

## Run Locally

Requires Python 3.11+. From the repository root (PowerShell):

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev]"
uvicorn app.main:app --reload
```

On macOS/Linux, activate with `source .venv/bin/activate`.

- App: [http://127.0.0.1:8000/app](http://127.0.0.1:8000/app)
- Landing page: [http://127.0.0.1:8000/](http://127.0.0.1:8000/)
- API docs (dev): [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs)

With no `DATABASE_URL`, Closebrief runs locally on SQLite + FAISS. With no auth provider configured, local requests use the development admin identity. Import and deterministic computation work without an LLM key. Drafting AI commentary requires `OPENAI_API_KEY` (or `LLM_PROVIDER=anthropic` with `ANTHROPIC_API_KEY`).

Sample datasets are included in [data/sample_fpa.csv](data/sample_fpa.csv) and [data/sample_marketing.csv](data/sample_marketing.csv). To seed read-only demo workspaces at startup:

```powershell
$env:DEMO_MODE = "true"
```

See [DEPLOY.md](DEPLOY.md) for production Postgres/pgvector, Supabase Auth, Redis, Stripe, and Render deployment configuration.

## Tests & Evaluation

```powershell
python -m pytest -q
python -m ruff check app/ tests/ eval/
node --check ui/web/app.js
python -m eval.run --no-llm
```

Tests run against isolated SQLite databases by default; set `TEST_DATABASE_URL` only to a dedicated disposable Postgres database to run the Postgres suite.

## Architecture

- **Backend (`app/`):** FastAPI app, feature routers (`app/routers/`), deterministic compute engine (`app/compute/`), ingestion/mapping (`app/ingestion/`), context & vector retrieval (`app/context/`, `app/retrieval/`), LLM drafting & faithfulness guard (`app/generation/`), digests & notifications (`app/digest/`, `app/notifications/`), and Postgres migrations (`app/migrations/`).
- **Frontend (`ui/web/`):** Vanilla HTML, CSS, and JavaScript with self-hosted fonts and vendored browser libraries (`ui/web/vendor/`)—no bundler required.
- **DevOps & CI:** [Dockerfile](Dockerfile), [render.yaml](render.yaml), [DEPLOY.md](DEPLOY.md), and GitHub Actions workflows in `.github/workflows/`.
