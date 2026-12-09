---
name: Closebrief
description: "Night Stone" brand system (02 Night Close default + 01 Ledger Stone light mode); a month-end close review instrument where every figure is verified in code.
colors:
  accent: "#2dd48f"
  accent-hover: "#52e3a6"
  on-accent: "#04130d"
  bg: "#04070d"
  surface: "#0a101b"
  surface-2: "#0d1524"
  surface-3: "#131e33"
  line: "#1a2538"
  line-strong: "#283852"
  text: "#e8f1ff"
  text-2: "#b8cde8"
  text-3: "#7b8fa8"
  ice: "#8cc8ff"
  verified: "#2dd48f"
  verified-wash: "rgba(45,212,143,0.14)"
  review: "#f5b749"
  review-wash: "rgba(245,183,73,0.14)"
  exception: "#ff6b6b"
  exception-wash: "rgba(255,107,107,0.14)"
  select: "#8cc8ff"
  select-wash: "rgba(140,200,255,0.14)"
  stone-bg: "#ecebe8"
  stone-surface: "#ffffff"
  stone-surface-2: "#f4f3f0"
  stone-surface-3: "#e7e5df"
  stone-line: "#dcdad4"
  stone-line-strong: "#c4c1b8"
  stone-text: "#0a0a0a"
  stone-text-2: "#3f3e3a"
  stone-text-3: "#6a6861"
  stone-accent: "#0a7a4b"
  stone-accent-hover: "#07613b"
  stone-on-accent: "#ffffff"
  stone-review: "#b45309"
  stone-exception: "#d42e1f"
  stone-select: "#3b5bff"
typography:
  display:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "clamp(44px, 6vw, 80px)"
    fontWeight: 750
    lineHeight: 1
    letterSpacing: "-0.045em"
  headline:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "clamp(32px, 3.6vw, 48px)"
    fontWeight: 750
    lineHeight: 1.04
    letterSpacing: "-0.035em"
  title:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "clamp(24px, 2.2vw, 32px)"
    fontWeight: 750
    lineHeight: 1.08
    letterSpacing: "-0.03em"
  body:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 700
    letterSpacing: "0.06em"
  figure:
    fontFamily: "Red Hat Mono, ui-monospace, monospace"
    fontSize: "14px"
    fontWeight: 600
    fontFeature: "tnum"
  ui-xs:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 600
  ui-sm:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
  ui:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 500
  ui-md:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
  ui-lg:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 600
  lead:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 600
  subhead:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 700
  subhead-lg:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 700
  heading-sm:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 750
  heading:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 750
  heading-lg:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "30px"
    fontWeight: 750
  heading-xl:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "34px"
    fontWeight: 750
  display-sm:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "40px"
    fontWeight: 750
  display-md:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "50px"
    fontWeight: 750
  display-lg:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "64px"
    fontWeight: 750
rounded:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  pill: "999px"
spacing:
  xs: "8px"
  sm: "16px"
  md: "24px"
  lg: "40px"
  xl: "104px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.sm}"
    padding: "15px 24px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
    textColor: "{colors.on-accent}"
  button-ghost:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
    padding: "15px 24px"
  pane:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
    padding: "20px"
  queue-row:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
    padding: "10px"
  queue-row-selected:
    backgroundColor: "{colors.select-wash}"
    textColor: "{colors.text}"
  status-pill:
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "3px 10px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.sm}"
    padding: "12px 13px"
---

# Design System: Closebrief

## Overview

**Creative North Star: "The Review Instrument"**

Closebrief is an instrument for reviewing a month's close, not a dashboard of tiles. Every screen is organised around one loop: a queue of KPIs ordered by what needs a decision, the selected KPI's commentary read as a document, and an inspector beside it that traces every figure in that document to its source. The home page shows the same instrument working, so a visitor sees the product before they read about it.

It ships in two lightings of one instrument. **Night Close** (dark default) is deep midnight navy (`#04070d` ground, `#0a101b` pane) with mint emerald action and verified states, ice-blue selection, amber review, and coral exception; **Ledger Stone** (light) is warm stone (`#ecebe8` ground, `#ffffff` pane) with ink text, ledger green action, and pencil-blue selection. Colour carries state and nothing else: emerald is the action and "verified", amber is "needs review", coral/rose is "exception", blue is "selected". Every state colour travels with a word.

It must not drift toward paper or ledger textures (the previous direction), a single flat green, a grid of equal KPI cards, neon-on-black developer tooling, or bland grey corporate.

**Key Characteristics:**
- Queue | document | inspector, the same three parts on every KPI surface.
- Hairline structure (1px lines), soft shadows on panes only, 8 to 16px radii, pill status chips.
- Schibsted Grotesk set tight for words; Red Hat Mono for every figure.
- Checked figures inside prose are highlighted and link to their trace.
- Light and dark from the same semantic tokens in `ui/web/theme.css`; shared marketing/legal chrome in `ui/web/site.css`.

## Colors

Restrained: calm neutrals, one action colour, and four state colours that always carry a word.

### Primary
- **Mint / Ledger Green** (`#2dd48f` night / `#0a7a4b` stone): the primary action, the brand ring of the logo, active navigation icons. The brand green commitment from PRODUCT.md.
- **Hover Green** (`#52e3a6` night / `#07613b` stone): hover state of the primary action.

### Secondary
- **Selection Blue** (`#8cc8ff` night / `#3b5bff` stone): the selected queue row, focus rings, inline links. Means "you are here", never a state.

### Tertiary
- **Review Amber** (`#f5b749` night / `#b45309` stone): "needs review", "draft ready", deviations to look at.
- **Exception Coral / Red** (`#ff6b6b` night / `#d42e1f` stone): anomalies, failed figure checks, destructive actions.
- **Verified** (`#2dd48f` night / `#0a7a4b` stone): figures and commentary that passed the check, approved items.

### Neutral
- **Midnight Navy** (`#04070d`) / **Ledger Stone** (`#ecebe8`): page ground.
- **Pane** (`#0a101b` / `#ffffff`), **Pane Inset** (`#0d1524` / `#f4f3f0`), **Pane Sunken** (`#131e33` / `#e7e5df`): the three surface depths.
- **Frost / Ink** (`#e8f1ff` / `#0a0a0a`), **Secondary** (`#b8cde8` / `#3f3e3a`), **Muted** (`#7b8fa8` / `#6a6861`): text tiers; Muted still clears 4.5:1 on every surface.
- **Hairline** (`#1a2538` / `#dcdad4`) and **Strong hairline** (`#283852` / `#c4c1b8`): structure.

### Named Rules
**The State Has A Word Rule.** No colour stands alone: every dot, pill or tint is paired with its label ("Exception", "Needs review", "Approved", "4 of 4 figures verified").

**The One Action Rule.** Emerald fills only the primary action of a view. Secondary actions are ghost buttons on a hairline.

**The 4.5 Rule.** Every text and state token clears 4.5:1 on every surface in both themes, including state text on its own wash.

## Typography

**Display Font:** Schibsted Grotesk (with system-ui)
**Body Font:** Schibsted Grotesk (with system-ui)
**Label/Mono Font:** Red Hat Mono (with ui-monospace)

**Character:** A firm grotesque set tight for headlines and calm at reading sizes, beside a plain mono that makes every number line up and read as data.

### Hierarchy
- **Display** (750, clamp(44px, 6vw, 80px), 1): the home page headline only.
- **Headline** (750, clamp(32px, 3.6vw, 48px), 1.04): home page section heads.
- **Title** (750, clamp(24px, 2.2vw, 32px), 1.08): app page and KPI titles.
- **Body** (400, 17px, 1.55; commentary 18px, 1.75): copy and the commentary document; 36 to 40em measure.
- **Label** (700, 12px, 0.06em, uppercase): queue group headings, pane headings, table headers.
- **Figure** (Red Hat Mono 600, tabular): every number, including highlighted figures inside prose.
- **UI steps** (12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 30px): everything inside the app between label and title. No half-pixel sizes; nothing under 12px.

### Named Rules
**The Mono Means Data Rule.** Mono is for figures and codes only; never for prose, buttons or headings.

**The No-Kicker Rule.** Labels head panes and groups; they never float as a small line above a headline.

## Layout

The app is a **Month Workspace**. Each close (a month, quarter or year) is one workspace.

- **Sidebar:** the closes list, newest first, each with its status pill, "N of M approved" and a 4px progress bar (data in 20%, drafted 30%, approved 40%, shared 10%); an M/Q/Y switch lists quarters or years instead. Below it, places across months: Analyze, Context library, Data and imports, and Settings (admins). Phones get a slide-in drawer.
- **Month header** (sticky on desktop): the close's title and status, a Ctrl K jump button, and one primary button naming the next step ("Draft 1 commentary", "Approve 5 drafts", "Send the digest"). Under it the tabs: Overview, KPIs, Context, Digest, Board pack, Data.
- **URLs:** `#month=YYYY-MM&tab=…[&metric=…]` inside a close; `#analyze`, `#library`, `#data`, `#settings=costs|notifications|users` across months. Every older hash redirects.
- **Overview:** the close checklist (import, review, reasons, approve, share) beside "at a glance" movers and the activity feed; the review queue sits under it for people who approve. Executives and viewers land on Digest instead.
- **KPIs:** the review instrument: a 340px sticky queue beside the document, which splits into commentary (fluid) and a 320px inspector. Below 1360px the inspector stacks; below 900px one pane at a time, and the KPI queue starts right under the tabs.
- **Context:** notes list (380px) beside the open note or the new-note form; a "This close / All notes" filter inside a close.
- **Digest:** one document per close beside a 300px column of earlier digests.
- **Analyze:** a 260px tool list beside the one open tool.

The marketing site (`ui/web/home.html` + `ui/web/site.css`) uses a 1200px container (32px gutters, 20px on phones) with 112px section spacing (72px on phones) and varied section topologies: full-width sticky site nav, centred hero over a real captured product screenshot frame (with inline 34-second tour video), sources line, 5/7 verification split, 6-step vertical close stepper + panel, alternating product feature rows (Overview screenshot, interactive working paper, Board pack screenshot), hairline-divided 3-column trust list, 3-tier pricing with cadence toggle and free strip, 4/8 FAQ split, full-bleed closing band, and a 4-column footer. Legal/trust pages (`/security`, `/privacy`, `/terms`) share the same site nav and footer in Read mode with a sticky 220px "On this page" outline beside a 68ch body column.

**The Real Product Rule.** The marketing site shows real captured product screens labelled as sample data, never invented mock dashboards; the only HTML mock is the interactive working paper.

## Elevation & Depth

Depth comes from three surface tints and hairlines; shadows appear only on panes and the home preview.

### Shadow Vocabulary
- **Pane** (`box-shadow: 0 1px 2px rgba(16,24,40,.05), 0 12px 32px -18px rgba(16,24,40,.28)`; night: `0 1px 0 rgba(0,0,0,.35), 0 18px 44px -24px rgba(0,0,0,.85)`): panes, panels, the sign-in sheet.
- **Showcase** (`box-shadow: 0 2px 4px rgba(16,24,40,.04), 0 40px 80px -30px rgba(16,24,40,.35)`): the home page's workspace preview only.

### Named Rules
**The Flat Controls Rule.** Buttons, chips, rows and inputs are flat. No offset shadows, no glow, no coloured edge stripes; selection is a tinted fill with a 1px ring.

## Shapes

Softly rounded and consistent: 4px on keycaps and tiny marks; 8px on buttons, inputs and queue rows; 12px on banners; 16px on panes and the preview; full pills for every status and filter chip. Status dots are 8px circles.

## Components

### Buttons
- **Shape:** gently rounded (8px).
- **Primary:** emerald fill, white text (night: dark text on light emerald), 700 weight; 15px 24px on the home page, 9px 15px in the app.
- **Hover / Focus:** fill deepens; 1px press; 2px selection-blue focus ring.
- **Ghost:** pane fill with a strong hairline; sunken fill on hover.

### Chips
- **Status pills:** label weight, full pill, state colour on its wash ("Exception", "4 of 4 figures verified", "Draft").
- **Queue counts:** pane-coloured pills with a state dot ("0 exceptions", "7 to review", "0 approved").
- **Filters:** full pills; the selected one fills with ink.

### Cards / Containers
- **Corner Style:** 16px.
- **Background:** Pane.
- **Shadow Strategy:** Pane shadow (see Elevation).
- **Border:** 1px hairline.
- **Internal Padding:** 20px; pane headings are uppercase labels.

### Inputs / Fields
- **Style:** pane fill, strong hairline, 8px corners, label above in 13px slate.
- **Focus:** selection-blue border with a 3px blue wash.
- **Error:** exception-rose border and a message under the field.

### Navigation
- **Closes list:** each close is a row button: name, status pill (In progress amber, Ready to share amber, Shared emerald), "N of M approved", and an emerald progress bar. The open close is a pane-coloured tab with a hairline ring.
- **Places:** inset fill, 14px items, uppercase group labels; the active item is a pane-coloured tab with an emerald icon.
- **Tabs:** 14px semibold, 2px emerald underline on the current tab, counts in mono beside the label; they scroll sideways on phones.

### Close Checklist (signature)
Five rows: a 20px box (emerald with a check when done, dashed when waiting on an earlier step), the step as an action ("Approve 5 drafts"), one line of detail, and either a "Done" pill, a "Waiting" pill or an Open button that goes to the exact fix. The same checklist appears on the home page preview and on the Data tab (data health: missing figures, missing budgets).

### KPI Queue (signature)
Grouped in review order (Exceptions, Needs review, Approved, No data this period) with uppercase group labels and counts. Each row: an 8px state dot, the KPI name, the variance that matters in mono (vs plan, else period-on-period), and a one-line status in words ("$102K · MoM · Draft ready"). The selected row takes the blue wash and ring.

### Document + Inspector (signature)
The commentary reads as a document at 18px with checked figures highlighted; beside it the inspector lists Figures (actual, budget, vs plan, vs prior period, year on year), the trend and budget-vs-actual charts, and the trace for each figure. Hovering or focusing a highlighted figure lights its trace.

### Logo
The **Closing Ring**: an emerald ring closing around an ink check (night: light emerald and warm white), beside the wordmark "close" (800) + "brief" (500). App icon and favicon: the ring and check on an ink square. Files in `ui/web/brand/`.

## Do's and Don'ts

### Do:
- **Do** order every KPI list by what needs a decision: exceptions first.
- **Do** pair every state colour with its word.
- **Do** set every figure in Red Hat Mono, and highlight checked figures inside prose.
- **Do** build both themes from the semantic tokens in `ui/web/theme.css`; never hard-code a hex in a component.
- **Do** show selection as the blue wash and 1px ring.
- **Do** label sample data wherever a visitor could take it for real.

### Don't:
- **Don't** lay KPIs out as a grid of equal cards.
- **Don't** use coloured left or right edge stripes, offset shadows or glows on controls.
- **Don't** put a small label above a headline.
- **Don't** use text glyphs as icons; draw them as SVG.
- **Don't** return to paper, ruled-pad or ledger textures, a single flat green, neon-on-black, or grey corporate.
