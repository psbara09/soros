# Playwright CLI Test Suite

Test any web app. Write simple YAML scripts. Get screenshots, Excel reports, and Word docs automatically.

---

## Get Started (5 minutes)

```bash
git clone <your-repo-url>
cd playwright-cli-test-suite
npm install
npm run setup
```

Then:
1. Open `config.yaml` → change the URL to your app
2. Open `test-scripts/smoke-tests.yaml` → write your tests
3. Run: `npm run run-script -- smoke-tests`

That's it. You'll get a Word report + screenshots automatically.

---

## How It Works

You write test steps in plain YAML:

```yaml
tests:
  - id: TC-001
    name: "User can login and see dashboard"
    credential: my_user
    steps:
      - wait-for-load: ""
      - assert-text: "Welcome"
      - click: "Products"
      - assert-url: "/products"
      - screenshot: "products-page"
```

The framework:
1. Opens a browser
2. Logs in with the credential you specified
3. Runs each step
4. Takes before/after screenshots
5. Generates a Word report with everything

---

## Commands

| What you want | Command |
|--------------|---------|
| Run tests | `npm run run-script -- smoke-tests` |
| Run only some tests | `npm run run-script -- smoke-tests --tags login` |
| Run against staging | `npm run run-script -- smoke-tests --env staging` |
| First-time setup | `npm run setup` |

---

## Configuration

There are 3 files:

| File | What it's for | Pushed to Git? |
|------|--------------|----------------|
| `config.yaml` | Team settings (URL, users, auth steps) | Yes |
| `config.local.yaml` | Your personal overrides | No |
| `.env` | Passwords and secrets | No |

### Change the target app

```yaml
# config.yaml
app:
  url: "https://your-app.com"
  name: "My App"
```

### Add login steps

```yaml
# config.yaml
auth:
  enabled: true
  steps:
    - action: "fill"
      target: "Email"          # What the field is labeled
      value: "${USERNAME}"     # Pulls from .env
    - action: "fill"
      target: "Password"
      value: "${PASSWORD}"
    - action: "click"
      target: "Sign In"       # Button text
```

### Add users

```yaml
# config.yaml
credentials:
  john:
    username: "john@company.com"
    password: "${JOHN_PASSWORD}"
    description: "Regular user"
  admin:
    username: "admin@company.com"
    password: "${ADMIN_PASSWORD}"
    description: "Admin access"
```

Then in `.env`:
```
JOHN_PASSWORD=secret123
ADMIN_PASSWORD=admin456
```

### Watch tests run (see the browser)

```yaml
# config.local.yaml
browser:
  headed: true
```

---

## Writing Test Scripts

Create a YAML file in `test-scripts/`:

```yaml
# test-scripts/my-tests.yaml
name: "My App Tests"
data: "my-data.yaml"        # optional test data

setup:                       # runs once at the start
  - goto: "${APP_URL}"

tests:
  - id: TC-001
    name: "Login works"
    tags: [smoke, login]
    credential: john
    steps:
      - wait-for-load: ""
      - assert-text: "Dashboard"

  - id: TC-002
    name: "Can add item to cart"
    tags: [smoke, cart]
    credential: john
    steps:
      - click: "Add to cart"
      - assert-text: "Item added"
      - screenshot: "item-in-cart"

teardown:                    # runs once at the end
  - logout: ""
```

### What you can do in steps

**Click, type, fill forms:**
```yaml
- click: "Submit"
- fill: "First Name → John"
- type: "hello"
- press: "Enter"
- select: "Country → Canada"
- check: "I agree"
```

**Check things are correct:**
```yaml
- assert-text: "Order confirmed"
- assert-not-text: "Error"
- assert-element: "Checkout button"
- assert-url: "/success"
```

**Wait for things:**
```yaml
- wait: "2000"                    # wait 2 seconds
- wait-for-text: "Loading done"  # wait until this text shows up
- wait-for-element: "Continue"   # wait until button appears
- wait-for-load: ""              # wait for page to finish loading
```

**Switch users:**
```yaml
- logout: ""
- login-as: "admin"
```

**Take extra screenshots:**
```yaml
- screenshot: "before-submit"
```

---

## Test Data

Put data in `test-data/whatever.yaml`:

```yaml
# test-data/my-data.yaml
checkout:
  name: "John Doe"
  zip: "10001"
```

Reference in your script with `data:` at the top, then use `${data.checkout.name}` in steps:

```yaml
data: "my-data.yaml"
tests:
  - steps:
      - fill: "Name → ${data.checkout.name}"
```

---

## What You Get After a Run

Every run creates a folder:

```
test-results/run-2026-06-25-143022/
  ├── screenshots/
  │   ├── TC-001-before.png     ← auto: before the action
  │   ├── TC-001-after.png      ← auto: after the action
  │   └── TC-001-item-in-cart.png  ← manual screenshot from your step
  ├── test-report-*.docx        ← Word document (auto-generated)
  └── results.json              ← raw data
```

---

## Features

Full details in **[FEATURES.md](./FEATURES.md)**.

- ✅ YAML test scripts with explicit steps
- ✅ Assertions (text, elements, URLs, field values)
- ✅ Wait strategies (text, elements, URLs, fixed time)
- ✅ Named credentials (multi-user switching)
- ✅ External test data files
- ✅ Before/after screenshots (automatic)
- ✅ Manual screenshots mid-test
- ✅ Tags for running subsets
- ✅ Multiple environments (dev/staging/prod)
- ✅ Auto-retry on flaky failures
- ✅ Setup/teardown steps
- ✅ Network mocking
- ✅ Slack/Teams notifications
- ✅ Word report auto-generation
- ✅ Excel-based test management (alternative mode)
- ✅ Jira/Confluence requirement fetching

---

## For AI Assistants

If you're an AI agent working with this project, read **[AI-CONTEXT.md](./AI-CONTEXT.md)** — it has everything you need to understand the architecture, run commands, and extend the framework.

---

## License

ISC
