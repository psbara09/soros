# 🤖 AI Agent Context (Read This First)

**This file is for AI coding assistants** — Kiro, GitHub Copilot, Cursor, Claude Code, Windsurf, etc.

It contains everything you need to understand, run, debug, and extend this project. If you're a human, check README.md instead.

---

## What This Project Is

This is an **end-to-end testing framework** built on top of [Playwright CLI](https://playwright.dev/agent-cli/introduction) (`@playwright/cli` npm package). It is NOT the standard Playwright test runner — it uses the CLI tool designed for AI coding agents, which provides token-efficient browser control through shell commands.

**Core idea**: Write test scripts in YAML → framework executes them via Playwright CLI → produces Excel + Word + screenshots as output.

---

## Prerequisites

- **Node.js 20+** (required by @playwright/cli)
- **npm** (comes with Node)
- OS: Windows, macOS, or Linux

---

## Installation & First-Time Setup

```bash
npm install                 # Install all dependencies
npm run setup               # Installs Chromium browser + creates directories
```

The `setup` command does:
1. Validates `config.yaml` can be parsed
2. Creates output directories (`test-cases/`, `test-results/`, `requirements/`)
3. Creates sample `requirements/requirements.md` if missing
4. Copies `.env.example` to `.env` if missing
5. Installs Chromium (and optionally Firefox/WebKit) via `playwright-cli install-browser --with-deps`

---

## Project File Map

```
ROOT/
├── config.yaml              # PRIMARY CONFIG — app URL, auth, credentials, browser settings
├── config.local.yaml        # LOCAL OVERRIDES — gitignored, auto-merges over config.yaml
├── .env                     # SECRETS — passwords, API tokens (gitignored)
├── .env.example             # Template showing required env vars (committed)
├── package.json             # Node project, scripts defined here
├── README.md                # User-facing documentation
├── FEATURES.md              # Full feature reference with examples
├── SETUP.md                 # THIS FILE — AI agent context guide
│
├── src/                     # Framework source code
│   ├── config-loader.js     # Loads config.yaml + config.local.yaml + .env, merges them
│   ├── playwright-runner.js # Wrapper around playwright-cli binary (spawn commands)
│   ├── script-runner.js     # YAML script executor (the main engine)
│   ├── run-tests.js         # Excel-based test executor (legacy/alternative mode)
│   ├── generate-tests.js    # Parses requirements.md → generates Excel test cases
│   ├── generate-report.js   # Creates Word (.docx) report from run results
│   ├── fetch-requirements.js# Fetches from Jira/Confluence → requirements.md
│   └── setup.js             # First-time setup wizard
│
├── test-scripts/            # YAML test scripts (user-authored)
│   └── smoke-tests.yaml     # Example: 6 test cases with assertions + data
│
├── test-data/               # External test data files
│   └── sample-data.yaml     # Example: checkout info, product names
│
├── requirements/            # Requirements source documents
│   └── requirements.md      # Markdown requirements for Excel generation
│
├── test-cases/              # Generated Excel files (gitignored)
│   └── test-cases-*.xlsx
│
└── test-results/            # All run outputs (gitignored)
    ├── latest-results.json  # Pointer to most recent run
    └── run-YYYY-MM-DD-HHmmss/
        ├── screenshots/     # Before/after + manual screenshots
        ├── results.json     # Machine-readable results
        ├── test-cases-*.xlsx
        └── test-report-*.docx
```

---

## How the Config System Works

**Loading order** (in `src/config-loader.js`):
1. Parse `config.yaml` (required, base config)
2. Parse `config.local.yaml` (optional, deep-merges over base)
3. Resolve `${VAR}` references in auth steps → replaced with `process.env.VAR`
4. Resolve `${VAR}` in credential usernames/passwords → same
5. Resolve relative paths to absolute

**Key config sections:**
- `app.url` — target application URL
- `app.name` — display name for reports
- `browser.*` — headed/headless, timeout, retries, screenshot flags
- `environments.*` — named URL overrides (selected via `--env` flag)
- `auth.enabled` — whether to auto-login
- `auth.steps[]` — login form actions (fill/click by accessible name)
- `auth.logout_steps[]` — logout actions
- `credentials.*` — named user aliases with username/password/description
- `requirements.source` — "file", "jira", or "confluence"
- `output.*` — paths for test-cases, test-results, screenshots
- `scripts.path` — where YAML test scripts live
- `test_data.path` — where test data YAML files live
- `notifications.*` — Slack/Teams webhook config

---

## How Playwright CLI Works (Critical Context)

This project does NOT use Playwright's Node.js API directly. It shells out to the `playwright-cli` binary:

```
node_modules/.bin/playwright-cli <command> [args]
```

**The binary is invoked via `spawnSync` in `src/playwright-runner.js`.**

Key behaviors:
- `playwright-cli open <url>` — opens browser, returns page snapshot
- `playwright-cli snapshot` — returns accessibility tree (YAML) with element `[ref=eNN]` IDs
- `playwright-cli click <ref>` — clicks element by ref ID
- `playwright-cli fill <ref> "text"` — fills text into element
- `playwright-cli screenshot` — takes PNG, returns file path
- `playwright-cli close` — closes browser

**Element targeting**: The CLI uses the page's accessibility tree. Elements are found by their accessible name (label, placeholder, button text). The runner's `findRef(snapshotOutput, name)` method does fuzzy matching:
1. Exact match on accessible name
2. Case-insensitive match
3. Partial/contains match

**Session persistence**: Once `open` is called, the browser stays running. All subsequent commands operate on the same session until `close` is called.

---

## The Two Execution Modes

### Mode 1: Script-Based (Recommended)

```bash
npm run run-script -- <script-name> [--tags t1,t2] [--env envName]
```

- Reads `test-scripts/<script-name>.yaml`
- Executes each test case's `steps` array sequentially
- Supports assertions, waits, credentials, test data, screenshots
- Each run creates a unique `test-results/run-*/` folder

### Mode 2: Excel-Based (Legacy)

```bash
npm run generate        # requirements.md → Excel
npm run run-tests       # Execute from Excel
npm run report          # Create Word report
```

- Uses keyword-matching on test case titles to determine actions
- Less precise, but good for stakeholder-facing test case management
- The Excel file has columns: TC ID, Title, Credential, Description, Steps, Expected, Priority, Status, Last Run, Notes

---

## Script YAML Schema

```yaml
name: "string"                    # Display name
description: "string"             # Optional description
data: "filename.yaml"             # Optional test data file (from test-data/)

setup:                            # Optional: runs once before all tests
  - <step>

tests:                            # Required: array of test cases
  - id: "TC-001"                  # Unique ID
    name: "string"                # Test case name
    tags: [tag1, tag2]            # Optional: for filtering
    credential: "alias"           # Optional: login as this user
    expect_error: true|false      # Optional: login failure = PASS
    steps:                        # Required: array of step actions
      - <step>

teardown:                         # Optional: runs once after all tests
  - <step>
```

### Step action format

Steps are either strings or single-key objects:

```yaml
# Object format (most common)
- goto: "https://example.com"
- click: "Submit"
- fill: "Email → user@test.com"
- assert-text: "Welcome"

# String format (for actions without values)
- wait-for-load
```

---

## Complete Step Action Reference

### Navigation
| Action | Value | Example |
|--------|-------|---------|
| `goto` | URL (supports `${APP_URL}`) | `goto: "${APP_URL}/login"` |
| `back` | (empty) | `back: ""` |
| `forward` | (empty) | `forward: ""` |
| `reload` | (empty) | `reload: ""` |

### Interactions
| Action | Value | Example |
|--------|-------|---------|
| `click` | Element label/text | `click: "Add to cart"` |
| `fill` | `"Field → value"` | `fill: "Email → ${data.user.email}"` |
| `type` | Text to type | `type: "hello world"` |
| `press` | Key name | `press: "Enter"` |
| `select` | `"Dropdown → option"` | `select: "Country → United States"` |
| `check` | Checkbox label | `check: "I agree to terms"` |
| `hover` | Element label | `hover: "Profile Menu"` |

### Assertions
| Action | Value | Example |
|--------|-------|---------|
| `assert-text` | Expected text | `assert-text: "Order confirmed"` |
| `assert-not-text` | Unexpected text | `assert-not-text: "Error"` |
| `assert-element` | Element label | `assert-element: "Checkout"` |
| `assert-no-element` | Element label | `assert-no-element: "Loading"` |
| `assert-url` | URL substring | `assert-url: "/dashboard"` |
| `assert-value` | `"Field → expected"` | `assert-value: "Email → john@test.com"` |

### Waits
| Action | Value | Example |
|--------|-------|---------|
| `wait` | Milliseconds | `wait: "3000"` |
| `wait-for-text` | Text to appear | `wait-for-text: "Results loaded"` |
| `wait-for-element` | Element label | `wait-for-element: "Continue"` |
| `wait-for-url` | URL substring | `wait-for-url: "/results"` |
| `wait-for-load` | (empty) | `wait-for-load: ""` |

### Auth
| Action | Value | Example |
|--------|-------|---------|
| `login-as` | Credential alias | `login-as: "admin"` |
| `logout` | (empty) | `logout: ""` |

### Screenshots
| Action | Value | Example |
|--------|-------|---------|
| `screenshot` | Label name | `screenshot: "form-filled"` |

### Network
| Action | Value | Example |
|--------|-------|---------|
| `mock` | `"pattern → file"` | `mock: "**/api/data → ./fixtures/data.json"` |
| `unmock` | (empty) | `unmock: ""` |

---

## Variable Resolution

Variables in step values are resolved in this order:

1. `${APP_URL}` → `config.app.url` (or environment-specific URL)
2. `${data.path.to.key}` → value from the test data YAML file
3. `${ANY_NAME}` → `process.env.ANY_NAME` (from `.env` or system)

Example:
```yaml
- fill: "First Name → ${data.checkout.first_name}"
- goto: "${APP_URL}/products"
- fill: "API Key → ${API_KEY}"
```

---

## How Results Are Stored

Every execution creates:
```
test-results/run-YYYY-MM-DD-HHmmss/
  ├── screenshots/
  │   ├── TC-001-before.png       # Auto: before action
  │   ├── TC-001-after.png        # Auto: after action
  │   ├── TC-001-form-filled.png  # Manual: from screenshot step
  │   └── ...
  ├── results.json                # { runId, runDir, scriptName, results[] }
  ├── test-cases-run-*.xlsx       # Excel snapshot (Excel mode only)
  └── test-report-run-*.docx      # Word report (after npm run report)
```

`results.json` schema:
```json
{
  "runId": "run-2026-06-25-143022",
  "runDir": "/path/to/run/folder",
  "scriptName": "smoke-tests",
  "results": [
    {
      "id": "TC-001",
      "name": "User can login",
      "status": "PASS",
      "error": "",
      "attempts": 1,
      "credential": "standard_user",
      "tags": ["login", "smoke"],
      "screenshots": { "before": "TC-001-before.png", "after": "TC-001-after.png" },
      "timestamp": "2026-06-25T14:30:22.000Z"
    }
  ]
}
```

---

## Key Commands Reference

| Command | Script File | Purpose |
|---------|------------|---------|
| `npm run setup` | `src/setup.js` | First-time setup |
| `npm run run-script -- <name>` | `src/script-runner.js` | Execute YAML test script |
| `npm run run-script -- <name> --tags X` | `src/script-runner.js` | Filter by tags |
| `npm run run-script -- <name> --env X` | `src/script-runner.js` | Use environment |
| `npm run generate` | `src/generate-tests.js` | Requirements → Excel |
| `npm run run-tests` | `src/run-tests.js` | Execute from Excel |
| `npm run report` | `src/generate-report.js` | Generate Word report |
| `npm run report <runId>` | `src/generate-report.js` | Report for specific run |
| `npm run full-run` | run-tests + report | Both in sequence |
| `npm run fetch-requirements` | `src/fetch-requirements.js` | Pull from Jira/Confluence |

---

## How to Add a New Test Script

1. Create `test-scripts/my-feature.yaml`
2. Define `name`, optional `data`, `setup`, `tests`, `teardown`
3. Run: `npm run run-script -- my-feature`

## How to Add a New Credential

1. Edit `config.yaml` under `credentials:`
2. Add:
   ```yaml
   my_alias:
     username: "the-username"
     password: "${MY_ALIAS_PASS}"
     description: "What this account is for"
   ```
3. Set `MY_ALIAS_PASS=actual-password` in `.env`
4. Use in scripts: `credential: my_alias` or `login-as: "my_alias"`

## How to Add a New Environment

1. Edit `config.yaml` under `environments:`
2. Add:
   ```yaml
   staging:
     url: "https://staging.myapp.com"
   ```
3. Run: `npm run run-script -- smoke-tests --env staging`

## How to Add Test Data

1. Create/edit a file in `test-data/` (e.g., `test-data/users.yaml`)
2. Reference in script: `data: "users.yaml"`
3. Use in steps: `${data.key.subkey}`

---

## Architecture Notes for Enhancement

### Adding a new step action

1. Open `src/script-runner.js`
2. Find the `executeSingleStep()` function
3. Add a new `case 'your-action':` in the switch statement
4. The function receives `(runner, action, value, config, screenshotsDir, tcId, stepIndex)`
5. Return `{ success: true }` or `{ success: false, error: "message" }`

### Adding a new config section

1. Add the section to `config.yaml`
2. The `config-loader.js` will automatically include it in the merged config object
3. Access it in any script via `config.your_section.your_key`

### How the PlaywrightRunner works

- Located: `src/playwright-runner.js`
- Class: `PlaywrightRunner`
- Calls `spawnSync()` to the CLI binary at `node_modules/.bin/playwright-cli`
- Two exec methods:
  - `exec(command)` — splits by space, for simple commands
  - `execRaw(commandStr)` — passes raw string to shell, for commands with quotes/URLs
- Element finding: `findRef(snapshotOutput, name)` — parses snapshot YAML, fuzzy-matches accessible names
- All methods are synchronous (spawnSync)

### Adding a new reporter/output format

1. Create `src/generate-<format>.js`
2. Load results from `test-results/latest-results.json` (has `runDir` and `results[]`)
3. Read screenshots from `runDir/screenshots/`
4. Add npm script to `package.json`

---

## Common Tasks for AI Agents

### "Run the smoke tests"
```bash
npm run run-script -- smoke-tests
```

### "Run only login tests"
```bash
npm run run-script -- smoke-tests --tags login
```

### "Create a new test script for the payments feature"
1. Create `test-scripts/payments.yaml`
2. Add test cases with steps
3. Reference any needed test data

### "Add assertions to verify checkout total"
```yaml
- assert-text: "$43.18"
```

### "Change the target URL to localhost"
Edit `config.local.yaml`:
```yaml
app:
  url: "http://localhost:3000"
```

### "Watch tests run visually"
Edit `config.local.yaml`:
```yaml
browser:
  headed: true
```

### "Add a retry for flaky tests"
Edit `config.yaml`:
```yaml
browser:
  retries: 2
```

---

## Gotchas & Important Notes

1. **Playwright CLI ≠ Playwright Test Runner** — this uses `@playwright/cli` (the AI agent CLI tool), not `@playwright/test`
2. **All browser commands are synchronous** — `spawnSync` blocks until the CLI responds
3. **Element refs are ephemeral** — they change on every page navigation/mutation; always take a fresh `snapshot()` before interacting
4. **`config.local.yaml` can be empty/comments-only** — the loader handles null gracefully
5. **Screenshots require a running browser session** — can't take screenshots after `close()`
6. **The `fill` step format uses `→` (unicode arrow)** — not `->`. Copy from examples.
7. **Tags filter with OR logic** — `--tags a,b` matches tests with tag `a` OR tag `b`
8. **Exit code 1 on any failure** — useful for CI/CD integration
9. **Runs never overwrite each other** — each gets a unique timestamped folder
10. **The `.env` file is loaded by `dotenv`** — available as `process.env.*` everywhere
