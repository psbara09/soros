/**
 * Script Runner - Executes YAML test scripts with multiple test cases.
 * Each script file contains multiple test cases with explicit steps.
 * 
 * Usage: npm run run-script -- <script-name>
 * Example: npm run run-script -- login-tests
 */
const fs = require('fs');
const path = require('path');
const yaml = require('yaml');
const { loadConfig, ensureDirectories } = require('./config-loader');
const { PlaywrightRunner } = require('./playwright-runner');

function generateRunId() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `run-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

async function main() {
  const config = loadConfig();
  ensureDirectories(config);

  // Parse CLI args
  const args = parseArgs(process.argv.slice(2));
  const scriptName = args._[0];
  const envName = args.env || 'default';
  const tags = args.tags ? args.tags.split(',').map(t => t.trim()) : null;

  if (!scriptName) {
    console.error('\n❌ Usage: npm run run-script -- <script-name> [--env <env>] [--tags <tag1,tag2>]\n');
    listAvailableScripts(config);
    process.exit(1);
  }

  // Resolve environment
  if (config.environments && config.environments[envName]) {
    config.app.url = config.environments[envName].url || config.app.url;
  }

  // Load script
  const scriptsDir = path.resolve(__dirname, '..', config.scripts?.path || './test-scripts');
  const scriptPath = path.join(scriptsDir, `${scriptName}.yaml`);
  if (!fs.existsSync(scriptPath)) {
    const altPath = path.join(scriptsDir, `${scriptName}.yml`);
    if (!fs.existsSync(altPath)) {
      console.error(`\n❌ Script not found: ${scriptPath}\n`);
      listAvailableScripts(config);
      process.exit(1);
    }
  }

  const scriptContent = fs.readFileSync(
    fs.existsSync(scriptPath) ? scriptPath : path.join(scriptsDir, `${scriptName}.yml`),
    'utf8'
  );
  const script = yaml.parse(scriptContent);

  // Load test data if referenced
  const testData = loadTestData(config, script.data);

  // Filter test cases by tags
  let testCases = script.tests || [];
  if (tags) {
    testCases = testCases.filter(tc => {
      const tcTags = tc.tags || [];
      return tags.some(t => tcTags.includes(t));
    });
  }

  // Create run folder
  const runId = generateRunId();
  const runDir = path.join(config.output.test_results, runId);
  const screenshotsDir = path.join(runDir, 'screenshots');
  fs.mkdirSync(screenshotsDir, { recursive: true });

  console.log(`\n🚀 Running Script: ${script.name || scriptName}`);
  console.log(`   App: ${config.app.url}`);
  console.log(`   Env: ${envName}`);
  console.log(`   Run: ${runId}`);
  console.log(`   Tests: ${testCases.length}${tags ? ` (filtered by: ${tags.join(', ')})` : ''}\n`);
  console.log('─'.repeat(60));

  // Initialize browser
  const runner = new PlaywrightRunner(config);
  const openResult = runner.open(config.app.url);
  if (!openResult.success) {
    console.error(`❌ Failed to open browser: ${openResult.error}`);
    process.exit(1);
  }

  // Run setup steps if defined
  if (script.setup) {
    console.log('\n   ⚙️  Running setup steps...');
    const setupResult = executeSteps(runner, script.setup, config, testData, screenshotsDir, 'setup');
    if (!setupResult.success) {
      console.error(`   ❌ Setup failed: ${setupResult.error}`);
      runner.close();
      process.exit(1);
    }
    console.log('   ✅ Setup complete.\n');
  }

  const results = [];
  let passed = 0, failed = 0, skipped = 0;

  // Execute each test case
  for (const tc of testCases) {
    const tcId = tc.id || `TC-${results.length + 1}`;
    console.log(`\n▶ ${tcId}: ${tc.name}`);

    let status = 'PASS';
    let errorMsg = '';
    let attempts = 0;
    const maxRetries = config.browser.retries || 0;

    // Retry loop
    while (attempts <= maxRetries) {
      attempts++;
      status = 'PASS';
      errorMsg = '';

      const startTime = Date.now();

      try {
        // Handle credential login
        if (tc.credential) {
          const snap = runner.snapshot();
          if (snap.success && !snap.output.includes('Username') && !snap.output.includes('Password')) {
            runner.logout();
          }
          const loginResult = runner.loginAs(tc.credential);
          if (!loginResult.success) {
            if (tc.expect_error) {
              status = 'PASS';
              break;
            }
            throw new Error(`Login as "${tc.credential}" failed: ${loginResult.error}`);
          }
        }

        // Take before screenshot
        takeScreenshot(runner, tcId, 'before', screenshotsDir);

        // Execute test steps
        const stepsResult = executeSteps(runner, tc.steps, config, testData, screenshotsDir, tcId);
        if (!stepsResult.success) {
          throw new Error(stepsResult.error);
        }

        // Wait and take after screenshot
        runner.waitForLoad();
        takeScreenshot(runner, tcId, 'after', screenshotsDir);

      } catch (err) {
        status = 'FAIL';
        errorMsg = err.message;
        takeScreenshot(runner, tcId, 'after-FAIL', screenshotsDir);

        if (attempts <= maxRetries) {
          console.log(`     ⟳ Retry ${attempts}/${maxRetries}...`);
          sleep(config.browser.retry_delay || 2000);
          continue;
        }
      }

      break; // Success or out of retries
    }

    const icon = status === 'PASS' ? '✅' : '❌';
    const retryInfo = attempts > 1 ? ` (attempt ${attempts})` : '';
    console.log(`  ${icon} ${status}${retryInfo}${errorMsg ? ' - ' + errorMsg : ''}`);

    if (status === 'PASS') passed++;
    else failed++;

    results.push({ id: tcId, name: tc.name, status, error: errorMsg, attempts,
      credential: tc.credential || '', tags: tc.tags || [],
      screenshots: { before: `${tcId}-before.png`, after: `${tcId}-after.png` },
      timestamp: new Date().toISOString() });
  }

  // Run teardown steps if defined
  if (script.teardown) {
    console.log('\n   ⚙️  Running teardown steps...');
    executeSteps(runner, script.teardown, config, testData, screenshotsDir, 'teardown');
    console.log('   ✅ Teardown complete.');
  }

  runner.close();

  // Save results
  const resultsData = { runId, runDir, scriptName, results };
  fs.writeFileSync(path.join(runDir, 'results.json'), JSON.stringify(resultsData, null, 2));
  const latestPath = path.join(config.output.test_results, 'latest-results.json');
  fs.writeFileSync(latestPath, JSON.stringify(resultsData, null, 2));

  // Summary
  console.log('\n' + '─'.repeat(60));
  console.log(`\n📊 Script Run Summary`);
  console.log(`   Script: ${script.name || scriptName}`);
  console.log(`   Run ID: ${runId}`);
  console.log(`   Total:  ${testCases.length}`);
  console.log(`   Passed: ${passed} ✅`);
  console.log(`   Failed: ${failed} ❌`);
  console.log(`   Pass Rate: ${((passed / testCases.length) * 100).toFixed(1)}%`);
  console.log(`\n   Results: ${runDir}\n`);

  // Send notifications
  await sendNotifications(config, resultsData);

  // Auto-generate Word report if configured
  if (config.output.generate_report !== false) {
    console.log('   📄 Generating Word report...');
    try {
      const { execSync } = require('child_process');
      execSync('node src/generate-report.js', {
        cwd: path.resolve(__dirname, '..'),
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const reportFile = fs.readdirSync(runDir).find(f => f.endsWith('.docx'));
      if (reportFile) {
        console.log(`   ✅ Report: ${path.join(runDir, reportFile)}\n`);
      }
    } catch (err) {
      console.log(`   ⚠️  Report generation failed: ${(err.stderr || err.message).split('\n')[0]}\n`);
    }
  }

  if (failed > 0) process.exit(1);
}

/**
 * Execute an array of step objects.
 */
function executeSteps(runner, steps, config, testData, screenshotsDir, tcId) {
  if (!steps || !Array.isArray(steps)) return { success: true };

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const stepStr = typeof step === 'string' ? step : Object.keys(step)[0];
    const stepValue = typeof step === 'string' ? '' : Object.values(step)[0];

    // Resolve variables in step values
    const resolvedValue = resolveVariables(
      typeof stepValue === 'string' ? stepValue : JSON.stringify(stepValue),
      config, testData
    );

    const result = executeSingleStep(runner, stepStr, resolvedValue, config, screenshotsDir, tcId, i);
    if (!result.success) {
      return { success: false, error: `Step ${i + 1} (${stepStr}): ${result.error}` };
    }
  }

  return { success: true };
}

/**
 * Execute a single step command.
 */
function executeSingleStep(runner, action, value, config, screenshotsDir, tcId, stepIndex) {
  const snap = () => runner.snapshot();

  switch (action) {
    // --- Navigation ---
    case 'goto':
      return runner.goto(resolveVariables(value, config));
    case 'back':
      return runner.exec('go-back');
    case 'forward':
      return runner.exec('go-forward');
    case 'reload':
      return runner.exec('reload');

    // --- Interactions ---
    case 'click': {
      const s = snap();
      if (!s.success) return s;
      const ref = runner.findRef(s.output, value);
      if (!ref) return { success: false, error: `Element "${value}" not found` };
      return runner.click(ref);
    }
    case 'fill': {
      // value format: "Target" → "text"  OR  { target: "Field", value: "text" }
      let target, text;
      if (typeof value === 'string' && value.includes('→')) {
        [target, text] = value.split('→').map(s => s.trim().replace(/^"|"$/g, ''));
      } else if (typeof value === 'object') {
        target = value.target;
        text = value.value;
      } else {
        return { success: false, error: `Fill step needs "Target → value" format` };
      }
      const s = snap();
      if (!s.success) return s;
      const ref = runner.findRef(s.output, target);
      if (!ref) return { success: false, error: `Field "${target}" not found` };
      return runner.fill(ref, resolveVariables(text, config));
    }
    case 'type':
      return runner.type(value);
    case 'press':
      return runner.press(value);
    case 'select': {
      let target, val;
      if (value.includes('→')) {
        [target, val] = value.split('→').map(s => s.trim().replace(/^"|"$/g, ''));
      } else {
        return { success: false, error: `Select needs "Target → option" format` };
      }
      const s = snap();
      if (!s.success) return s;
      const ref = runner.findRef(s.output, target);
      if (!ref) return { success: false, error: `Dropdown "${target}" not found` };
      return runner.select(ref, val);
    }
    case 'check': {
      const s = snap();
      if (!s.success) return s;
      const ref = runner.findRef(s.output, value);
      if (!ref) return { success: false, error: `Checkbox "${value}" not found` };
      return runner.check(ref);
    }
    case 'hover': {
      const s = snap();
      if (!s.success) return s;
      const ref = runner.findRef(s.output, value);
      if (!ref) return { success: false, error: `Element "${value}" not found` };
      return runner.exec(`hover ${ref}`);
    }

    // --- Assertions ---
    case 'assert-text':
    case 'verify-text': {
      const s = snap();
      if (!s.success) return s;
      if (!s.output.includes(value)) {
        return { success: false, error: `Text "${value}" not found on page` };
      }
      return { success: true };
    }
    case 'assert-not-text':
    case 'verify-not-text': {
      const s = snap();
      if (!s.success) return s;
      if (s.output.includes(value)) {
        return { success: false, error: `Text "${value}" should NOT be on page but was found` };
      }
      return { success: true };
    }
    case 'assert-element':
    case 'verify-element': {
      const s = snap();
      if (!s.success) return s;
      const ref = runner.findRef(s.output, value);
      if (!ref) return { success: false, error: `Element "${value}" not found` };
      return { success: true };
    }
    case 'assert-no-element':
    case 'verify-no-element': {
      const s = snap();
      if (!s.success) return s;
      const ref = runner.findRef(s.output, value);
      if (ref) return { success: false, error: `Element "${value}" should NOT exist but was found` };
      return { success: true };
    }
    case 'assert-url':
    case 'verify-url': {
      const s = snap();
      if (!s.success) return s;
      if (!s.output.includes(value)) {
        return { success: false, error: `URL should contain "${value}" but doesn't` };
      }
      return { success: true };
    }
    case 'assert-value':
    case 'verify-value': {
      // Format: "Field → expected-value"
      let target, expected;
      if (value.includes('→')) {
        [target, expected] = value.split('→').map(s => s.trim().replace(/^"|"$/g, ''));
      } else {
        return { success: false, error: `verify-value needs "Field → expected" format` };
      }
      const result = runner.execRaw(`verify-value "${target}" "${expected}"`);
      if (!result.success && result.output && result.output.includes('Error')) {
        return { success: false, error: `Field "${target}" value mismatch` };
      }
      return { success: true };
    }

    // --- Wait strategies ---
    case 'wait': {
      const ms = parseInt(value) || 1000;
      sleep(ms);
      return { success: true };
    }
    case 'wait-for-text': {
      const timeout = config.browser.timeout || 30000;
      const start = Date.now();
      while (Date.now() - start < timeout) {
        const s = snap();
        if (s.success && s.output.includes(value)) return { success: true };
        sleep(500);
      }
      return { success: false, error: `Timed out waiting for text "${value}"` };
    }
    case 'wait-for-element': {
      const timeout = config.browser.timeout || 30000;
      const start = Date.now();
      while (Date.now() - start < timeout) {
        const s = snap();
        if (s.success && runner.findRef(s.output, value)) return { success: true };
        sleep(500);
      }
      return { success: false, error: `Timed out waiting for element "${value}"` };
    }
    case 'wait-for-url': {
      const timeout = config.browser.timeout || 30000;
      const start = Date.now();
      while (Date.now() - start < timeout) {
        const s = snap();
        if (s.success && s.output.includes(value)) return { success: true };
        sleep(500);
      }
      return { success: false, error: `Timed out waiting for URL to contain "${value}"` };
    }
    case 'wait-for-load':
      runner.waitForLoad();
      return { success: true };

    // --- Auth ---
    case 'login-as':
    case 'login': {
      return runner.loginAs(value);
    }
    case 'logout':
      return runner.logout();

    // --- Screenshots ---
    case 'screenshot': {
      const label = value || `step-${stepIndex}`;
      takeScreenshot(runner, tcId, label, screenshotsDir);
      return { success: true };
    }

    // --- Network ---
    case 'mock': {
      // value: "pattern → response-file"
      if (value.includes('→')) {
        const [pattern, respFile] = value.split('→').map(s => s.trim());
        const respPath = path.resolve(__dirname, '..', respFile);
        if (fs.existsSync(respPath)) {
          return runner.execRaw(`route "${pattern}" --body "${respPath}"`);
        }
      }
      return runner.execRaw(`route "${value}"`);
    }
    case 'unmock':
      return runner.exec('unroute');

    default:
      return { success: false, error: `Unknown action: ${action}` };
  }
}

// ─── Helpers ────────────────────────────────────────────────────

function resolveVariables(str, config, testData) {
  if (!str || typeof str !== 'string') return str;
  // Resolve ${APP_URL} first (built-in)
  str = str.replace(/\$\{APP_URL\}/g, config.app.url || '');
  // Resolve ${data.key} from test data
  if (testData) {
    str = str.replace(/\$\{data\.(\w+(?:\.\w+)*)\}/g, (_, keyPath) => {
      return getNestedValue(testData, keyPath) || '';
    });
  }
  // Resolve ${ENV_VAR} references last (from .env / process.env)
  str = str.replace(/\$\{(\w+)\}/g, (match, key) => {
    return process.env[key] !== undefined ? process.env[key] : match;
  });
  return str;
}

function getNestedValue(obj, path) {
  return path.split('.').reduce((o, k) => (o && o[k] !== undefined) ? o[k] : '', obj);
}

function loadTestData(config, dataRef) {
  if (!dataRef) return {};
  const dataDir = path.resolve(__dirname, '..', config.test_data?.path || './test-data');
  const dataPath = path.join(dataDir, typeof dataRef === 'string' ? dataRef : 'default.yaml');
  if (!fs.existsSync(dataPath)) return {};
  return yaml.parse(fs.readFileSync(dataPath, 'utf8')) || {};
}

function takeScreenshot(runner, tcId, label, screenshotsDir) {
  const ssResult = runner.screenshot();
  if (!ssResult.success) return null;
  const rawPath = runner.extractScreenshotPath(ssResult.output);
  if (!rawPath) return null;
  const ext = path.extname(rawPath);
  const destName = `${tcId}-${label}${ext}`;
  const destPath = path.join(screenshotsDir, destName);
  const srcPath = path.resolve(__dirname, '..', rawPath);
  if (fs.existsSync(srcPath)) {
    fs.copyFileSync(srcPath, destPath);
    return destPath;
  }
  return null;
}

function sleep(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { /* busy wait */ }
}

function parseArgs(argv) {
  const result = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      result[key] = argv[i + 1] || true;
      i++;
    } else {
      result._.push(argv[i]);
    }
  }
  return result;
}

function listAvailableScripts(config) {
  const scriptsDir = path.resolve(__dirname, '..', config.scripts?.path || './test-scripts');
  if (!fs.existsSync(scriptsDir)) {
    console.log('   No scripts folder found. Create test-scripts/*.yaml\n');
    return;
  }
  const files = fs.readdirSync(scriptsDir).filter(f => f.endsWith('.yaml') || f.endsWith('.yml'));
  if (files.length === 0) {
    console.log('   No scripts found in test-scripts/\n');
    return;
  }
  console.log('   Available scripts:');
  files.forEach(f => console.log(`     - ${f.replace(/\.ya?ml$/, '')}`));
  console.log('');
}

async function sendNotifications(config, resultsData) {
  if (!config.notifications || !config.notifications.enabled) return;

  const { results } = resultsData;
  const passed = results.filter(r => r.status === 'PASS').length;
  const failed = results.filter(r => r.status === 'FAIL').length;
  const total = results.length;
  const passRate = ((passed / total) * 100).toFixed(1);

  const summary = `Test Run: ${resultsData.runId}\nTotal: ${total} | Passed: ${passed} | Failed: ${failed} | Rate: ${passRate}%`;
  const hasFailures = failed > 0;

  // Slack
  if (config.notifications.slack) {
    const { webhook, on } = config.notifications.slack;
    const shouldSend = on === 'always' || (on === 'failure' && hasFailures) || (on === 'success' && !hasFailures);
    if (shouldSend && webhook) {
      try {
        const axios = require('axios');
        await axios.post(webhook, { text: `🧪 ${summary}` });
      } catch (err) { /* silent */ }
    }
  }

  // Teams
  if (config.notifications.teams) {
    const { webhook, on } = config.notifications.teams;
    const shouldSend = on === 'always' || (on === 'failure' && hasFailures) || (on === 'success' && !hasFailures);
    if (shouldSend && webhook) {
      try {
        const axios = require('axios');
        await axios.post(webhook, { text: summary });
      } catch (err) { /* silent */ }
    }
  }
}

main().catch(err => {
  console.error(`\n❌ Error: ${err.message}\n`);
  process.exit(1);
});
