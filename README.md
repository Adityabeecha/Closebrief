# Closebrief

Closebrief is a month-end close workspace for turning financial data into reviewed variance commentary, white-label board packs, and leadership digests. Every KPI and variance is computed deterministically in code; AI drafts only the prose around those computed facts and your team's business context.

Every generated figure is verified against supplied facts or source context at its written precision, and directional wording (rise/fall, beat/miss) is checked against the computed change. You inspect, edit, and approve each draft before anything is shared.

Closebrief handles the last mile of month-end close commentary—your financial model stays in Excel, your ERP, or your FP&A system.

## Live Demo

Try it live at **[closebrief.onrender.com](https://closebrief.onrender.com)** with the built-in sample close or your own data.

### Watch a month-end close

[![35-second captioned Closebrief tour showing how a finance team explains a variance](docs/tour.webp)](https://adityabeecha.github.io/Closebrief/)

**[Play the full walkthrough with sound ? 4 min 50 sec](https://adityabeecha.github.io/Closebrief/)** ? [Chapters and transcript](docs/walkthrough.md) ? [English captions](docs/closebrief-walkthrough.vtt)

The 35-second preview above loops silently. The full player has audio, captions and 29 chapters. Both videos use sample data and AI-generated narration.

### From variance to board pack

**1. Find the exception.** December operating expenses came in $97,000 under plan. The overview shows how spending tracked against budget and which variances still need an explanation.

![December close overview with the expense trend and review priorities](docs/v4-overview.webp)

**2. Check the explanation.** The facilities team postponed an office refit until January. Review the figures and record the reason so a delay doesn?t get reported as a permanent saving.

![Operating Expenses review with actuals, plan, verified figures and the reason field](docs/v4-review.webp)

**3. Share the approved report.** Check the reporting period and approval count, then present the board pack or export a copy.

![December board pack with all ten KPIs approved and the export controls visible](docs/v4-pack.webp)

## Core Workflow

**Import -> review -> explain -> approve -> publish**

1. **Import or sync data:** Upload CSV/Excel exports (long, wide, or raw trial balance), sync from Google Sheets, or connect read-only QuickBooks Online / Xero OAuth integrations. Columns and units (e.g. `$ in thousands`) are mapped and recorded in an import receipt.
2. **Review variances & flags:** Inspect monthly, quarterly, and fiscal year-to-date actuals, plan/forecast deltas, department/product/region contributors, GL reclassification alerts, and YoY anomalies.
3. **Capture context:** Add context notes directly or send accountless `/explain` magic links to department owners so they can explain a variance without creating an account. Hidden Words redaction strips sensitive terms before any LLM call.
4. **Draft & verify commentary:** Generate plain-English commentary grounded in computed facts and context notes. Every figure is checked by the faithfulness guard, with full edit version history and prior-month comparison.
5. **Approve & lock:** Review in-app or share accountless `/approve` sign-off links with reviewers. Lock the close once approved so later imports cannot alter finalized figures or prose.
6. **Publish outputs:** Export white-label Board Packs (print/PDF, PowerPoint, Word), Auditor Flux Workpapers (Excel), or send approved leadership digests via email, Slack, or webhooks.

## Key Capabilities

- **Deterministic computation:** Actuals, plan/forecast variances, MoM/YoY deltas, YTD rollups, PVM bridges, derived KPIs, and anomaly detection calculated in Python/pandas—never by the LLM.
- **Multi-client & team ready:** Multi-Client Portfolio Command Center, workspace-scoped RLS, role-based access control (`admin`, `analyst`, `executive`, `viewer`), team invites, and audit activity logs.
- **White-label deliverables:** Custom firm name, accent color, logo, and footer across Board Packs and external review links.
- **Adaptive UI:** Night Close (dark) and Ledger Stone (light) themes with zero frontend build step.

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

With no `DATABASE_URL`, Closebrief runs locally on SQLite + FAISS. With no auth provider configured, local requests use the development admin identity. Import and deterministic computation work without an LLM key; drafting AI commentary requires `OPENAI_API_KEY` (or `LLM_PROVIDER=anthropic` with `ANTHROPIC_API_KEY`).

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
