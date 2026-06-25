/**
 * First-time setup: install browser, create directories, validate config.
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { loadConfig, ensureDirectories } = require('./config-loader');

function main() {
  console.log('\n🔧 Setting up Playwright CLI Test Suite...\n');

  // Validate config
  let config;
  try {
    config = loadConfig();
    console.log('  ✅ Config loaded successfully');
  } catch (err) {
    console.error(`  ❌ Config error: ${err.message}`);
    process.exit(1);
  }

  // Create directories
  ensureDirectories(config);
  const reqDir = path.resolve(__dirname, '..', 'requirements');
  fs.mkdirSync(reqDir, { recursive: true });
  console.log('  ✅ Output directories created');

  // Create sample requirements file if not exists
  const sampleReqPath = path.join(reqDir, 'requirements.md');
  if (!fs.existsSync(sampleReqPath)) {
    fs.writeFileSync(sampleReqPath, SAMPLE_REQUIREMENTS, 'utf8');
    console.log('  ✅ Sample requirements.md created');
  }

  // Create .env if not exists
  const envPath = path.resolve(__dirname, '..', '.env');
  const envExamplePath = path.resolve(__dirname, '..', '.env.example');
  if (!fs.existsSync(envPath) && fs.existsSync(envExamplePath)) {
    fs.copyFileSync(envExamplePath, envPath);
    console.log('  ✅ .env created from .env.example');
  }

  // Install browser
  console.log('\n  📦 Installing Chromium browser...');
  try {
    execSync('npx playwright-cli install-browser --with-deps', {
      cwd: path.resolve(__dirname, '..'),
      stdio: 'inherit',
    });
    console.log('  ✅ Browser installed');
  } catch (err) {
    console.log('  ⚠️  Browser install had issues (may already be installed)');
  }

  console.log('\n✅ Setup complete!\n');
  console.log('Next steps:');
  console.log('  1. Edit config.yaml with your app URL and settings');
  console.log('  2. Edit .env with credentials (if needed)');
  console.log('  3. Add your requirements to requirements/requirements.md');
  console.log('     OR configure Jira/Confluence in config.yaml and run: npm run fetch-requirements');
  console.log('  4. Generate test cases: npm run generate');
  console.log('  5. Review/edit the Excel file in test-cases/');
  console.log('  6. Run tests: npm run run-tests');
  console.log('  7. Generate report: npm run report\n');
}

const SAMPLE_REQUIREMENTS = `# Application Requirements

## Login Feature
- User can login with valid credentials
- User sees error message with invalid credentials
- Locked out user gets appropriate error message
- Empty username/password shows validation error

## Product Catalog
- Products are displayed on the inventory page
- User can sort products by name (A-Z)
- User can sort products by name (Z-A)
- User can sort products by price (low to high)
- User can sort products by price (high to low)

## Shopping Cart
- User can add a product to cart
- User can add multiple products to cart
- User can remove a product from cart
- Cart badge shows correct item count

## Checkout
- User can complete checkout with valid info
- User sees error if checkout form is empty
- Order summary shows correct items and total
- User gets confirmation after successful checkout

## Navigation
- User can logout successfully
- User can access product details page
- User can navigate back from cart to products
`;

main();
