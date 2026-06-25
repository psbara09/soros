# Features

Everything this test suite can do, with examples.

---

## Test Scripts

Write YAML files in `test-scripts/`. Each file is one test suite with multiple test cases.

```bash
npm run run-script -- my-tests
npm run run-script -- my-tests --tags smoke
npm run run-script -- my-tests --env staging
```

### Script structure

```yaml
name: "My Tests"
data: "data-file.yaml"       # optional

setup:                        # optional: runs before all tests
  - goto: "${APP_URL}"

tests:
  - id: TC-001
    name: "What this test checks"
    tags: [smoke, login]
    credential: user_alias    # optional: log in as this user
    expect_error: false       # set true if login should fail (e.g. locked user)
    steps:
      - click: "Button"
      - assert-text: "Expected text"

teardown:                     # optional: runs after all tests
  - logout: ""
```

---

## All Step Actions

### Clicking & typing

```yaml
- click: "Submit Order"              # click by button/link text
- fill: "Email → user@test.com"     # fill a field (Field name → value)
- type: "hello world"               # type into whatever is focused
- press: "Enter"                    # press a key
- select: "Country → Canada"        # pick dropdown option
- check: "Remember me"             # tick a checkbox
- hover: "Profile"                  # hover over element
```

### Navigation

```yaml
- goto: "https://example.com"       # go to URL
- goto: "${APP_URL}/products"       # use variable
- back: ""                          # browser back
- forward: ""                       # browser forward
- reload: ""                        # refresh page
```

### Assertions (checks)

If any of these fail, the test fails.

```yaml
- assert-text: "Welcome back"       # this text must be on the page
- assert-not-text: "Error"          # this text must NOT be on the page
- assert-element: "Checkout"        # element with this label must exist
- assert-no-element: "Spinner"      # element must NOT exist
- assert-url: "/dashboard"          # URL must contain this
- assert-value: "Email → john@x.com"  # field must have this value
```

### Waiting

```yaml
- wait: "2000"                      # pause 2 seconds
- wait-for-text: "Results"          # keep checking until text appears
- wait-for-element: "Continue"      # keep checking until element shows up
- wait-for-url: "/results"          # keep checking until URL changes
- wait-for-load: ""                 # wait for page to finish loading
```

All `wait-for-*` actions timeout after `browser.timeout` ms (default 30s).

### Users

```yaml
- login-as: "admin"                 # log in as named credential
- logout: ""                        # log out
```

### Screenshots

```yaml
- screenshot: "my-label"            # saves as TC-001-my-label.png
```

Every test also gets automatic `before` and `after` screenshots.

### Network mocking

```yaml
- mock: "**/api/products → ./fixtures/products.json"
- unmock: ""                        # remove all mocks
```

---

## Assertions

Assertions are how you verify your app is working correctly.

**"Is this text on the page?"**
```yaml
- assert-text: "Order confirmed"
```

**"Is this text NOT on the page?"**
```yaml
- assert-not-text: "Something went wrong"
```

**"Does this button/link/field exist?"**
```yaml
- assert-element: "Place Order"
```

**"Is the URL correct?"**
```yaml
- assert-url: "/checkout/success"
```

Elements are matched by their visible label — button text, link text, input placeholder, etc. No CSS selectors needed.

---

## Named Credentials

Define users once, use them everywhere.

### In config.yaml

```yaml
credentials:
  john:
    username: "john@test.com"
    password: "password123"
    description: "Regular user"
  admin:
    username: "admin@test.com"
    password: "${ADMIN_PASS}"        # from .env
    description: "Has admin access"
```

### In test scripts

```yaml
tests:
  - id: TC-001
    name: "Admin can delete users"
    credential: admin               # logs in as admin before steps run
    steps:
      - assert-text: "Admin Panel"
```

### Switching users mid-test

```yaml
steps:
  - login-as: "john"
  - click: "Add to cart"
  - logout: ""
  - login-as: "admin"
  - assert-text: "Admin Panel"
```

### When login should fail

For testing locked/disabled accounts:

```yaml
- id: TC-005
  name: "Disabled user gets error"
  credential: disabled_user
  expect_error: true                # framework treats login failure as PASS
  steps:
    - assert-text: "account has been disabled"
```

---

## Test Data

Keep test data separate from test logic.

### Create a data file

```yaml
# test-data/checkout.yaml
shipping:
  name: "Jane Smith"
  address: "123 Main St"
  city: "Seattle"
  zip: "98101"

payment:
  card: "4111111111111111"
  exp: "12/28"
  cvv: "123"
```

### Link it in your script

```yaml
# test-scripts/checkout-tests.yaml
name: "Checkout Tests"
data: "checkout.yaml"

tests:
  - id: TC-001
    steps:
      - fill: "Full Name → ${data.shipping.name}"
      - fill: "Address → ${data.shipping.address}"
      - fill: "City → ${data.shipping.city}"
      - fill: "ZIP → ${data.shipping.zip}"
```

---

## Screenshots

### Automatic (every test)

- `TC-001-before.png` — taken after login/navigation, before your steps run
- `TC-001-after.png` — taken after all steps complete

### Manual (in your steps)

```yaml
- fill: "Coupon → SAVE20"
- screenshot: "coupon-entered"      # → TC-001-coupon-entered.png
- click: "Apply"
- screenshot: "discount-applied"    # → TC-001-discount-applied.png
```

---

## Tags

Tag your tests, then run only what you need.

```yaml
tests:
  - id: TC-001
    tags: [smoke, login, critical]
  - id: TC-002
    tags: [regression, cart]
```

```bash
npm run run-script -- my-tests --tags smoke
npm run run-script -- my-tests --tags login,cart     # runs login OR cart tagged
```

---

## Environments

Define different URLs for dev/staging/prod:

```yaml
# config.yaml
environments:
  default:
    url: "http://localhost:3000"
  staging:
    url: "https://staging.myapp.com"
  prod:
    url: "https://myapp.com"
```

```bash
npm run run-script -- my-tests --env staging
```

`${APP_URL}` in scripts automatically uses the selected environment.

---

## Retry

Automatically retry failed tests (handles flaky networks, slow pages):

```yaml
# config.yaml
browser:
  retries: 2              # retry up to 2 times (3 attempts total)
  retry_delay: 2000       # wait 2s between retries
```

---

## Setup & Teardown

Run steps once at the beginning/end of the whole script:

```yaml
setup:
  - goto: "${APP_URL}/admin/reset"
  - wait-for-text: "Reset complete"

tests:
  - ...

teardown:
  - goto: "${APP_URL}/admin/cleanup"
```

---

## Auto Word Report

After tests finish, a Word document is generated automatically. It includes:
- Summary (total, passed, failed, pass rate)
- Each test case with details
- Before/after screenshots embedded

To disable:
```yaml
# config.yaml
output:
  generate_report: false
```

---

## Notifications

Get pinged when tests finish:

```yaml
# config.yaml
notifications:
  enabled: true
  slack:
    webhook: "${SLACK_WEBHOOK_URL}"
    on: "failure"          # "always", "failure", "success"
```

---

## Excel Mode (Alternative)

If you prefer spreadsheets over YAML:

```bash
npm run generate        # creates Excel from requirements.md
npm run run-tests       # runs tests from Excel
```

The Excel has columns: ID, Title, Credential, Description, Steps, Expected, Priority, Status, Last Run, Notes.

---

## Jira & Confluence

Pull requirements automatically:

```yaml
# config.yaml
requirements:
  source: "jira"
  jira:
    host: "https://company.atlassian.net"
    project_key: "PROJ"
    jql: "project = PROJ AND type = Story"
```

```bash
npm run fetch-requirements    # → saves to requirements/requirements.md
npm run generate              # → creates Excel from those requirements
```
