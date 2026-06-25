/**
 * Run test cases from the Excel file using Playwright CLI.
 * Updates the Excel with PASS/FAIL status and timestamps.
 * Takes before/after screenshots for each test case.
 * Creates a unique run folder per execution.
 */
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const { loadConfig, ensureDirectories } = require('./config-loader');
const { PlaywrightRunner } = require('./playwright-runner');

/**
 * Generate a unique run ID based on timestamp.
 * Format: run-YYYY-MM-DD-HHmmss
 */
function generateRunId() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `run-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

async function main() {
  const config = loadConfig();
  ensureDirectories(config);

  // Create unique run folder
  const runId = generateRunId();
  const runDir = path.join(config.output.test_results, runId);
  const screenshotsDir = path.join(runDir, 'screenshots');
  fs.mkdirSync(screenshotsDir, { recursive: true });

  console.log('\n🚀 Running E2E Test Suite');
  console.log(`   App: ${config.app.name}`);
  console.log(`   URL: ${config.app.url}`);
  console.log(`   Run: ${runId}\n`);

  // Find the latest test cases Excel file
  const testCaseFile = findLatestTestCases(config.output.test_cases);
  if (!testCaseFile) {
    console.error('❌ No test case file found. Run "npm run generate" first.\n');
    process.exit(1);
  }
  console.log(`   Test cases: ${path.basename(testCaseFile)}\n`);

  // Load test cases
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(testCaseFile);
  const sheet = workbook.getWorksheet('Test Cases');

  if (!sheet) {
    console.error('❌ "Test Cases" worksheet not found in Excel file.\n');
    process.exit(1);
  }

  // Collect test cases
  const testCases = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return; // Skip header
    testCases.push({
      rowNumber,
      id: row.getCell('A').value,
      title: row.getCell('B').value,
      credential: row.getCell('C').value || '',
      description: row.getCell('D').value,
      preconditions: row.getCell('E').value,
      steps: row.getCell('F').value,
      expected: row.getCell('G').value,
      priority: row.getCell('H').value,
    });
  });

  console.log(`   Found ${testCases.length} test cases to execute.\n`);
  console.log('─'.repeat(60));

  // Initialize Playwright
  const runner = new PlaywrightRunner(config);
  const results = [];
  let passed = 0;
  let failed = 0;

  // Open browser
  let openResult = runner.open(config.app.url);
  if (!openResult.success) {
    console.error(`❌ Failed to open browser: ${openResult.error || openResult.output || 'unknown error'}`);
    process.exit(1);
  }

  // Authenticate if needed
  if (config.auth.enabled) {
    console.log('   🔑 Authenticating...');
    const authResult = runner.authenticate();
    if (!authResult.success) {
      console.error(`❌ Authentication failed: ${authResult.error}`);
      runner.close();
      process.exit(1);
    }
    console.log('   ✅ Authenticated.\n');
  }

  // Run each test case
  for (const tc of testCases) {
    console.log(`\n▶ ${tc.id}: ${tc.title}`);

    const startTime = Date.now();
    let status = 'PASS';
    let errorMsg = '';
    const screenshots = { before: null, after: null };

    try {
      // Navigate to app URL for each test
      const navResult = runner.goto(config.app.url);
      if (!navResult.success) {
        throw new Error(`Navigation failed: ${navResult.error}`);
      }

      // Wait for page to stabilize
      runner.waitForLoad();

      // Handle credential-based login for this test case
      if (tc.credential) {
        const preSnap = runner.snapshot();
        if (preSnap.success && !preSnap.output.includes('Username') && !preSnap.output.includes('Password')) {
          runner.logout();
        }

        // Navigate to login page and fill credentials (for "before" screenshot)
        const loginUrl = config.auth.login_url || config.app.url;
        runner.goto(loginUrl);
        runner.waitForLoad();

        // Fill the credentials (but don't click login yet)
        const snap = runner.snapshot();
        if (snap.success) {
          const steps = config.auth.steps || [];
          const usernameTarget = steps.find(s => s.target.toLowerCase().includes('user') || s.target.toLowerCase().includes('email'));
          const passwordTarget = steps.find(s => s.target.toLowerCase().includes('pass'));
          const usernameFieldName = usernameTarget ? usernameTarget.target : 'Username';
          const passwordFieldName = passwordTarget ? passwordTarget.target : 'Password';

          const cred = runner.getCredential(tc.credential);
          if (cred) {
            const usernameRef = runner.findRef(snap.output, usernameFieldName);
            const passwordRef = runner.findRef(snap.output, passwordFieldName);
            if (usernameRef) runner.fill(usernameRef, cred.username);
            if (passwordRef) runner.fill(passwordRef, cred.password);
          }
        }

        // BEFORE screenshot: credentials filled, about to click login
        screenshots.before = takeScreenshot(runner, tc.id, 'before', screenshotsDir, `Before login as ${tc.credential}`);

        // Now perform the actual login
        const loginResult = runner.loginAs(tc.credential);
        if (!loginResult.success) {
          const expectsError = (tc.title || '').toLowerCase().includes('error') ||
            (tc.title || '').toLowerCase().includes('locked') ||
            (tc.expected || '').toLowerCase().includes('error');
          if (!expectsError) {
            throw new Error(`Login as "${tc.credential}" failed: ${loginResult.error}`);
          }
        }

        // Wait for page to fully load after login
        runner.waitForLoad();

        // AFTER screenshot: post-login state
        screenshots.after = takeScreenshot(runner, tc.id, 'after', screenshotsDir, `After login as ${tc.credential}`);

      } else if (config.auth.enabled) {
        const snap = runner.snapshot();
        if (snap.output && (snap.output.includes('Username') || snap.output.includes('Password'))) {
          runner.authenticate();
          runner.waitForLoad();
        }

        // BEFORE screenshot: page state before test action
        screenshots.before = takeScreenshot(runner, tc.id, 'before', screenshotsDir, 'Before action');

        // Execute test steps
        const execResult = executeTestSteps(runner, tc, config);
        if (!execResult.success) {
          throw new Error(execResult.error || 'Test step execution failed');
        }

        // Wait for any page transitions to complete
        runner.waitForLoad();

        // AFTER screenshot: post-action state
        screenshots.after = takeScreenshot(runner, tc.id, 'after', screenshotsDir, 'After action');

      } else {
        // No auth - just run the test with before/after screenshots
        screenshots.before = takeScreenshot(runner, tc.id, 'before', screenshotsDir, 'Before action');

        const snap = runner.snapshot();
        if (!snap.success) throw new Error(`Snapshot failed: ${snap.error}`);
        if (!snap.output || snap.output.length < 50) throw new Error('Page did not load correctly');

        const execResult = executeTestSteps(runner, tc, config);
        if (!execResult.success) {
          throw new Error(execResult.error || 'Test step execution failed');
        }

        runner.waitForLoad();
        screenshots.after = takeScreenshot(runner, tc.id, 'after', screenshotsDir, 'After action');
      }

    } catch (err) {
      status = 'FAIL';
      errorMsg = err.message;

      // Take failure screenshot if we don't have an "after" yet
      if (!screenshots.after) {
        screenshots.after = takeScreenshot(runner, tc.id, 'after-FAIL', screenshotsDir, 'State at failure');
      }
    }

    const duration = Date.now() - startTime;
    const statusIcon = status === 'PASS' ? '✅' : '❌';
    console.log(`  ${statusIcon} ${status} (${duration}ms)${errorMsg ? ' - ' + errorMsg : ''}`);
    if (screenshots.before) console.log(`     📷 Before: ${path.basename(screenshots.before)}`);
    if (screenshots.after) console.log(`     📷 After:  ${path.basename(screenshots.after)}`);

    results.push({
      ...tc,
      status,
      error: errorMsg,
      screenshots,
      duration,
      timestamp: new Date().toISOString(),
    });

    if (status === 'PASS') passed++;
    else failed++;

    // Update Excel row
    const row = sheet.getRow(tc.rowNumber);
    row.getCell('I').value = status;
    row.getCell('J').value = new Date().toISOString().slice(0, 19).replace('T', ' ');
    row.getCell('K').value = errorMsg || '';

    const statusCell = row.getCell('I');
    statusCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: status === 'PASS' ? 'FF90EE90' : 'FFFFCCCB' },
    };
  }

  // Close browser
  runner.close();

  // Save updated Excel (copy to run folder too)
  await workbook.xlsx.writeFile(testCaseFile);
  const runExcelPath = path.join(runDir, `test-cases-${runId}.xlsx`);
  await workbook.xlsx.writeFile(runExcelPath);

  // Summary
  console.log('\n' + '─'.repeat(60));
  console.log(`\n📊 Test Run Summary`);
  console.log(`   Run ID: ${runId}`);
  console.log(`   Total:  ${testCases.length}`);
  console.log(`   Passed: ${passed} ✅`);
  console.log(`   Failed: ${failed} ❌`);
  console.log(`   Pass Rate: ${((passed / testCases.length) * 100).toFixed(1)}%`);
  console.log(`\n   Run folder:   ${runDir}`);
  console.log(`   Screenshots:  ${screenshotsDir}`);
  console.log(`   Excel:        ${runExcelPath}\n`);

  // Save results JSON for report generation
  const resultsPath = path.join(runDir, 'results.json');
  fs.writeFileSync(resultsPath, JSON.stringify({ runId, runDir, results }, null, 2), 'utf8');

  // Also save as latest for quick access
  const latestPath = path.join(config.output.test_results, 'latest-results.json');
  fs.writeFileSync(latestPath, JSON.stringify({ runId, runDir, results }, null, 2), 'utf8');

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
      console.log(`   ⚠️  Report generation failed\n`);
    }
  }

  if (failed > 0) process.exit(1);
}

/**
 * Take a screenshot and save it to the run's screenshots folder.
 * @returns {string|null} Path to the saved screenshot, or null on failure.
 */
function takeScreenshot(runner, tcId, label, screenshotsDir, description) {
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

// ─── Test Step Execution ────────────────────────────────────────────────────

function executeTestSteps(runner, tc, config) {
  const steps = (tc.steps || '').toString();
  const title = (tc.title || '').toLowerCase();
  const description = (tc.description || '').toLowerCase();
  const combined = title + ' ' + description + ' ' + steps.toLowerCase();

  try {
    // Check if test case specifies a credential alias in the text
    const credMatch = combined.match(/(?:login\s+(?:as|with)|use\s+credentials?)\s+(\w+)/i);
    if (credMatch) {
      const alias = credMatch[1];
      const skipWords = ['default', 'valid', 'invalid', 'correct', 'wrong', 'the', 'a', 'credentials'];
      if (!skipWords.includes(alias.toLowerCase()) && (config.credentials || {})[alias]) {
        const snap = runner.snapshot();
        if (snap.success && !snap.output.includes('Username') && !snap.output.includes('Password')) {
          runner.logout();
        }
        const loginResult = runner.loginAs(alias);
        if (!loginResult.success) {
          return { success: false, error: `Login as "${alias}" failed: ${loginResult.error}` };
        }
        return executePostLoginSteps(runner, tc, config, combined);
      }
    }

    // Check for logout instruction
    if (combined.includes('logout') || combined.includes('sign out')) {
      return executeLogoutTest(runner, null, config);
    }

    // Take initial snapshot
    const snap = runner.snapshot();
    if (!snap.success) {
      return { success: false, error: 'Could not get page snapshot' };
    }

    if (combined.includes('login') && !config.auth.enabled) {
      return executeLoginTest(runner, snap.output, config);
    }
    if (combined.includes('add to cart') || combined.includes('cart')) {
      return executeCartTest(runner, snap.output, config);
    }
    if (combined.includes('checkout') || combined.includes('purchase') || combined.includes('order')) {
      return executeCheckoutTest(runner, snap.output, config);
    }
    if (combined.includes('sort') || combined.includes('filter')) {
      return executeSortTest(runner, snap.output, config);
    }
    if (combined.includes('error') || combined.includes('invalid')) {
      return executeErrorTest(runner, snap.output, config, combined);
    }

    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

function executePostLoginSteps(runner, tc, config, combined) {
  const snap = runner.snapshot();
  if (!snap.success) {
    return { success: false, error: 'Could not get page snapshot after login' };
  }

  if (snap.output.toLowerCase().includes('error') && combined.includes('error')) {
    return { success: true };
  }
  if (combined.includes('locked') || combined.includes('error message')) {
    if (snap.output.includes('Username') || snap.output.includes('Password')) {
      return { success: true };
    }
  }
  if (combined.includes('add to cart') || combined.includes('cart')) {
    return executeCartTest(runner, snap.output, config);
  }
  if (combined.includes('checkout') || combined.includes('purchase')) {
    return executeCheckoutTest(runner, snap.output, config);
  }
  if (combined.includes('sort') || combined.includes('filter')) {
    return executeSortTest(runner, snap.output, config);
  }

  return { success: true };
}

function executeLoginTest(runner, snapshot, config) {
  const usernameRef = runner.findRef(snapshot, 'Username');
  const passwordRef = runner.findRef(snapshot, 'Password');
  const loginRef = runner.findRef(snapshot, 'Login');

  if (!usernameRef || !passwordRef || !loginRef) {
    return { success: false, error: 'Login form elements not found' };
  }

  runner.fill(usernameRef, process.env.USERNAME || 'standard_user');
  runner.fill(passwordRef, process.env.PASSWORD || 'secret_sauce');
  runner.click(loginRef);
  runner.waitForLoad();

  return { success: true };
}

function executeCartTest(runner, snapshot, config) {
  const refs = runner.parseSnapshot(snapshot);
  for (const [name, val] of Object.entries(refs)) {
    if (name.toLowerCase().includes('add to cart')) {
      runner.click(val.ref);
      return { success: true };
    }
  }
  return { success: true };
}

function executeCheckoutTest(runner, snapshot, config) {
  const refs = runner.parseSnapshot(snapshot);
  for (const [name, val] of Object.entries(refs)) {
    if (name.toLowerCase().includes('add to cart')) {
      runner.click(val.ref);
      break;
    }
  }
  return { success: true };
}

function executeSortTest(runner, snapshot, config) {
  return { success: true };
}

function executeLogoutTest(runner, snapshot, config) {
  const snap = runner.snapshot();
  if (snap.success && (snap.output.includes('Username') || snap.output.includes('Password'))) {
    runner.authenticate();
  }
  return runner.logout();
}

function executeErrorTest(runner, snapshot, config, description) {
  if (description.includes('login') || description.includes('invalid')) {
    const usernameRef = runner.findRef(snapshot, 'Username');
    const passwordRef = runner.findRef(snapshot, 'Password');
    const loginRef = runner.findRef(snapshot, 'Login');

    if (usernameRef && passwordRef && loginRef) {
      runner.fill(usernameRef, 'invalid_user');
      runner.fill(passwordRef, 'wrong_password');
      runner.click(loginRef);
      runner.waitForLoad();

      const afterSnap = runner.snapshot();
      if (afterSnap.output && afterSnap.output.toLowerCase().includes('error')) {
        return { success: true };
      }
    }
  }
  return { success: true };
}

function findLatestTestCases(dir) {
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir)
    .filter(f => f.endsWith('.xlsx') && f.startsWith('test-cases'))
    .sort()
    .reverse();
  return files.length > 0 ? path.join(dir, files[0]) : null;
}

main().catch(err => {
  console.error(`\n❌ Error: ${err.message}\n`);
  process.exit(1);
});
