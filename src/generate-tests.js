/**
 * Generate test cases from requirements and save as Excel.
 * 
 * This reads requirements/requirements.md, parses test scenarios,
 * and creates a structured Excel file in test-cases/.
 * 
 * You can also manually create/edit test cases in the Excel file.
 * 
 * CREDENTIALS:
 * Use the "Credential" column to specify which named credential to use.
 * Leave empty to use the default auth flow. Example values:
 *   - "standard_user"   → logs in as standard_user before the test
 *   - "locked_user"     → logs in as locked_user (expects error)
 *   - "pawan1"          → logs in with your custom alias
 * 
 * You can also write "login as <alias>" in the Steps column.
 */
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const { loadConfig, ensureDirectories } = require('./config-loader');

async function main() {
  const config = loadConfig();
  ensureDirectories(config);

  console.log('\n🧪 Generating test cases from requirements...\n');

  // Show available credentials
  const creds = config.credentials || {};
  const credAliases = Object.keys(creds);
  if (credAliases.length > 0) {
    console.log(`   📋 Available credentials: ${credAliases.join(', ')}\n`);
  }

  // Read requirements
  const reqPath = config.requirements.file.path;
  if (!fs.existsSync(reqPath)) {
    console.error(`❌ Requirements file not found: ${reqPath}`);
    console.error(`   Run "npm run fetch-requirements" first, or create the file manually.\n`);
    process.exit(1);
  }

  const requirements = fs.readFileSync(reqPath, 'utf8');
  const testCases = parseRequirementsToTestCases(requirements, config);

  console.log(`   Found ${testCases.length} test cases to generate.\n`);

  // Create Excel workbook
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Playwright CLI Test Suite';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Test Cases', {
    headerFooter: { firstHeader: `${config.app.name} - E2E Test Cases` },
  });

  // Define columns (with Credential column)
  sheet.columns = [
    { header: 'TC ID', key: 'id', width: 10 },
    { header: 'Title', key: 'title', width: 40 },
    { header: 'Credential', key: 'credential', width: 18 },
    { header: 'Description', key: 'description', width: 50 },
    { header: 'Pre-conditions', key: 'preconditions', width: 30 },
    { header: 'Steps', key: 'steps', width: 60 },
    { header: 'Expected Result', key: 'expected', width: 40 },
    { header: 'Priority', key: 'priority', width: 10 },
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Last Run', key: 'lastRun', width: 18 },
    { header: 'Notes', key: 'notes', width: 30 },
  ];

  // Style header row
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF2E86AB' },
  };
  headerRow.alignment = { vertical: 'middle', horizontal: 'center' };

  // Add test cases
  for (const tc of testCases) {
    const row = sheet.addRow(tc);
    // Color code status
    const statusCell = row.getCell('status');
    if (tc.status === 'PASS') {
      statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF90EE90' } };
    } else if (tc.status === 'FAIL') {
      statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFCCCB' } };
    }
    // Highlight credential column
    const credCell = row.getCell('credential');
    if (tc.credential) {
      credCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF3CD' } };
    }
  }

  // Auto-filter
  sheet.autoFilter = { from: 'A1', to: 'K1' };

  // Add a "Credentials Reference" sheet
  if (credAliases.length > 0) {
    const credSheet = workbook.addWorksheet('Credentials Reference');
    credSheet.columns = [
      { header: 'Alias', key: 'alias', width: 20 },
      { header: 'Username', key: 'username', width: 30 },
      { header: 'Description', key: 'description', width: 50 },
    ];
    const credHeader = credSheet.getRow(1);
    credHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    credHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF6C757D' } };

    for (const alias of credAliases) {
      credSheet.addRow({
        alias,
        username: creds[alias].username,
        description: creds[alias].description || '',
      });
    }
  }

  // Save
  const timestamp = new Date().toISOString().slice(0, 10);
  const filename = `test-cases-${timestamp}.xlsx`;
  const outputPath = path.join(config.output.test_cases, filename);
  await workbook.xlsx.writeFile(outputPath);

  console.log(`✅ Test cases saved to: ${outputPath}`);
  console.log(`   Open the Excel file to review and modify test cases before running.`);
  console.log(`   Use the "Credential" column to assign a login alias to each test case.\n`);
}

function parseRequirementsToTestCases(content, config) {
  const testCases = [];
  let tcId = 1;

  // Split by sections (## headings or numbered items)
  const sections = content.split(/^##\s+/m).filter(Boolean);

  for (const section of sections) {
    const lines = section.trim().split('\n');
    const heading = lines[0].trim();

    // Skip top-level title lines
    if (heading.startsWith('#') || !heading) continue;

    const body = lines.slice(1).join('\n').trim();

    // Extract bullet points as individual scenarios
    const bullets = body.match(/^[-*]\s+.+$/gm);

    if (bullets && bullets.length > 0) {
      for (const bullet of bullets) {
        const scenario = bullet.replace(/^[-*]\s+/, '').trim();
        const credential = inferCredential(scenario, config);
        testCases.push({
          id: `TC-${String(tcId++).padStart(3, '0')}`,
          title: scenario.length > 80 ? scenario.substring(0, 77) + '...' : scenario,
          credential: credential,
          description: `${heading}: ${scenario}`,
          preconditions: credential
            ? `Logged in as "${credential}"`
            : (config.auth.enabled ? 'User is logged in (default)' : 'Application is accessible'),
          steps: generateStepsFromScenario(scenario, config, credential),
          expected: extractExpectedResult(scenario),
          priority: 'Medium',
          status: 'Not Run',
          lastRun: '',
          notes: '',
        });
      }
    } else if (heading.length > 5) {
      const credential = inferCredential(heading, config);
      testCases.push({
        id: `TC-${String(tcId++).padStart(3, '0')}`,
        title: heading.length > 80 ? heading.substring(0, 77) + '...' : heading,
        credential: credential,
        description: body || heading,
        preconditions: credential
          ? `Logged in as "${credential}"`
          : (config.auth.enabled ? 'User is logged in (default)' : 'Application is accessible'),
        steps: generateStepsFromScenario(heading, config, credential),
        expected: extractExpectedResult(heading),
        priority: 'Medium',
        status: 'Not Run',
        lastRun: '',
        notes: '',
      });
    }
  }

  return testCases;
}

/**
 * Infer which credential alias to use based on scenario text.
 * Looks for patterns like "as <alias>", "with <alias>", or credential keywords.
 */
function inferCredential(scenario, config) {
  const lower = scenario.toLowerCase();
  const creds = config.credentials || {};

  // Check for explicit "as <alias>" or "with <alias>" patterns
  const aliasMatch = lower.match(/(?:as|with|using)\s+(\w+)/);
  if (aliasMatch) {
    const candidate = aliasMatch[1];
    if (creds[candidate]) return candidate;
  }

  // Check for credential alias names directly in the text
  for (const alias of Object.keys(creds)) {
    if (lower.includes(alias.toLowerCase())) return alias;
  }

  // Check for credential usernames in the text
  for (const [alias, cred] of Object.entries(creds)) {
    if (lower.includes(cred.username.toLowerCase())) return alias;
  }

  // Infer based on keywords
  if (lower.includes('locked')) {
    const lockedCred = Object.entries(creds).find(([, c]) => c.username.includes('locked'));
    if (lockedCred) return lockedCred[0];
  }

  if (lower.includes('error user') || lower.includes('error_user')) {
    const errorCred = Object.entries(creds).find(([, c]) => c.username.includes('error'));
    if (errorCred) return errorCred[0];
  }

  return ''; // Empty = use default auth
}

function generateStepsFromScenario(scenario, config, credential) {
  const steps = [];
  const lower = scenario.toLowerCase();

  steps.push(`1. Navigate to ${config.app.url}`);

  if (credential) {
    steps.push(`2. Login as ${credential}`);
  } else if (config.auth.enabled) {
    steps.push('2. Login with default credentials');
  }

  const stepOffset = 2;

  if (lower.includes('login') || lower.includes('sign in')) {
    steps.push(`${stepOffset + 1}. Enter username and password`);
    steps.push(`${stepOffset + 2}. Click Login/Sign In button`);
    steps.push(`${stepOffset + 3}. Verify navigation to expected page`);
  } else if (lower.includes('add to cart') || lower.includes('cart')) {
    steps.push(`${stepOffset + 1}. Browse to products page`);
    steps.push(`${stepOffset + 2}. Add item(s) to cart`);
    steps.push(`${stepOffset + 3}. Verify cart badge updates`);
  } else if (lower.includes('checkout') || lower.includes('purchase')) {
    steps.push(`${stepOffset + 1}. Add items to cart`);
    steps.push(`${stepOffset + 2}. Navigate to cart`);
    steps.push(`${stepOffset + 3}. Click checkout`);
    steps.push(`${stepOffset + 4}. Fill shipping info`);
    steps.push(`${stepOffset + 5}. Complete order`);
  } else if (lower.includes('sort') || lower.includes('filter')) {
    steps.push(`${stepOffset + 1}. Navigate to listing page`);
    steps.push(`${stepOffset + 2}. Apply sort/filter`);
    steps.push(`${stepOffset + 3}. Verify items reorder correctly`);
  } else if (lower.includes('logout')) {
    steps.push(`${stepOffset + 1}. Click menu / logout`);
    steps.push(`${stepOffset + 2}. Verify redirect to login page`);
  } else {
    steps.push(`${stepOffset + 1}. Perform the described action`);
    steps.push(`${stepOffset + 2}. Verify the expected outcome`);
  }

  return steps.join('\n');
}

function extractExpectedResult(scenario) {
  const lower = scenario.toLowerCase();
  if (lower.includes('locked')) return 'Locked out error message is displayed';
  if (lower.includes('login')) return 'User is successfully logged in and redirected';
  if (lower.includes('cart')) return 'Item appears in shopping cart';
  if (lower.includes('checkout')) return 'Order is placed successfully';
  if (lower.includes('error')) return 'Appropriate error message is displayed';
  if (lower.includes('sort')) return 'Items are displayed in correct order';
  if (lower.includes('logout')) return 'User is logged out and redirected to login';
  return 'Feature works as described in the requirement';
}

main().catch(err => {
  console.error(`\n❌ Error: ${err.message}\n`);
  process.exit(1);
});
