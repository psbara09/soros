/**
 * Auto-Discovery Engine
 * 
 * Explores a website via Playwright CLI, discovers pages/forms/actions,
 * generates requirements and test scripts automatically.
 * 
 * Usage:
 *   npm run discover                 # Uses URL from config.yaml
 *   npm run discover -- --url https://example.com
 */
const fs = require('fs');
const path = require('path');
const yaml = require('yaml');
const { loadConfig, ensureDirectories } = require('./config-loader');
const { PlaywrightRunner } = require('./playwright-runner');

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

async function main() {
  const config = loadConfig();
  ensureDirectories(config);
  const args = parseArgs(process.argv.slice(2));

  const url = args.url || config.app.url;
  const maxPages = parseInt(args.pages) || 10;

  console.log('\n🔍 Auto-Discovery Mode');
  console.log(`   URL: ${url}`);
  console.log(`   Max pages to explore: ${maxPages}\n`);
  console.log('─'.repeat(60));

  const runner = new PlaywrightRunner(config);
  const openResult = runner.open(url);
  if (!openResult.success) {
    console.error(`❌ Failed to open browser: ${openResult.error}`);
    process.exit(1);
  }

  const discovery = {
    pages: [],
    forms: [],
    navigation: [],
    actions: [],
  };
  const visitedUrls = new Set([url]);

  // Step 1: Explore the landing page
  console.log('\n   📄 Exploring landing page...');
  runner.waitForLoad();
  const landingSnap = runner.snapshot();
  if (!landingSnap.success) {
    console.error('❌ Could not snapshot landing page');
    runner.close();
    process.exit(1);
  }

  const landingPage = analyzePage(runner, url, landingSnap.output);
  discovery.pages.push(landingPage);
  console.log(`      Found: ${landingPage.forms.length} forms, ${landingPage.links.length} links, ${landingPage.buttons.length} buttons`);

  // Step 2: Handle login if there's a login form
  if (landingPage.hasLoginForm && config.auth.enabled) {
    console.log('\n   🔑 Login form detected. Authenticating...');
    const authResult = runner.authenticate();
    if (authResult.success) {
      console.log('      ✅ Logged in.');
      runner.waitForLoad();
      const postLoginSnap = runner.snapshot();
      if (postLoginSnap.success) {
        const postLoginUrl = getPageUrl(postLoginSnap.output) || url;
        const postLoginPage = analyzePage(runner, postLoginUrl, postLoginSnap.output);
        postLoginPage.name = postLoginPage.title || 'Main Page';
        discovery.pages.push(postLoginPage);
        console.log(`      Found: ${postLoginPage.forms.length} forms, ${postLoginPage.links.length} links, ${postLoginPage.buttons.length} buttons`);

        // Try navigating to common paths
        const commonPaths = ['/cart', '/cart.html', '/checkout', '/account', '/profile', '/settings'];
        for (const p of commonPaths) {
          const testUrl = new URL(p, url).href;
          const navResult = runner.goto(testUrl);
          if (navResult.success) {
            runner.waitForLoad();
            const snap = runner.snapshot();
            if (snap.success) {
              const realUrl = getPageUrl(snap.output) || testUrl;
              // Only add if we actually navigated somewhere new (not redirected to login)
              if (!snap.output.includes('Username') || !snap.output.includes('Password')) {
                if (!visitedUrls.has(realUrl)) {
                  visitedUrls.add(realUrl);
                  const page = analyzePage(runner, realUrl, snap.output);
                  page.name = page.title || p.replace(/[\/\.html]/g, '');
                  if (page.buttons.length > 0 || page.forms.length > 0) {
                    discovery.pages.push(page);
                    console.log(`      → ${page.name}: ${page.buttons.length} buttons, ${page.forms.length} forms`);
                  }
                }
              }
            }
          }
        }
        // Navigate back to post-login page
        runner.goto(postLoginUrl);
        runner.waitForLoad();
      }
    } else {
      console.log(`      ⚠️  Auth failed: ${authResult.error}`);
    }
  }

  // Step 3: Explore linked pages
  const pagesToVisit = [];

  // Collect navigation links from discovered pages
  for (const page of discovery.pages) {
    for (const link of page.links) {
      if (link.url && !visitedUrls.has(link.url) && isSameOrigin(url, link.url)) {
        pagesToVisit.push(link);
      }
    }
  }

  let explored = 0;
  console.log(`\n   🗺️  Exploring linked pages (up to ${maxPages})...`);

  for (const link of pagesToVisit) {
    if (explored >= maxPages) break;
    if (visitedUrls.has(link.url)) continue;
    visitedUrls.add(link.url);

    console.log(`      → ${link.name || link.url}`);
    const navResult = runner.goto(link.url);
    if (!navResult.success) continue;

    runner.waitForLoad();
    const snap = runner.snapshot();
    if (!snap.success) continue;

    const page = analyzePage(runner, link.url, snap.output);
    page.name = link.name || page.title || link.url;
    discovery.pages.push(page);
    explored++;

    // Discover more links from this page
    for (const newLink of page.links) {
      if (newLink.url && !visitedUrls.has(newLink.url) && isSameOrigin(url, newLink.url)) {
        pagesToVisit.push(newLink);
      }
    }
  }

  console.log(`      Explored ${explored} additional pages.`);

  runner.close();

  // Step 4: Generate requirements
  console.log('\n   📋 Generating requirements...');
  const requirements = generateRequirements(discovery, config);
  const reqDir = path.resolve(__dirname, '..', 'requirements');
  fs.mkdirSync(reqDir, { recursive: true });
  const reqPath = path.join(reqDir, 'requirements.md');
  fs.writeFileSync(reqPath, requirements, 'utf8');
  console.log(`      Saved: ${reqPath}`);

  // Step 5: Generate test script
  console.log('\n   🧪 Generating test script...');
  const script = generateTestScript(discovery, config);
  const scriptsDir = path.resolve(__dirname, '..', config.scripts?.path || './test-scripts');
  fs.mkdirSync(scriptsDir, { recursive: true });
  const scriptPath = path.join(scriptsDir, 'auto-discovered.yaml');
  fs.writeFileSync(scriptPath, yaml.stringify(script, { lineWidth: 120 }), 'utf8');
  console.log(`      Saved: ${scriptPath}`);

  // Summary
  console.log('\n' + '─'.repeat(60));
  console.log('\n✅ Discovery complete!\n');
  console.log(`   Pages explored:  ${discovery.pages.length}`);
  console.log(`   Forms found:     ${discovery.pages.reduce((sum, p) => sum + p.forms.length, 0)}`);
  console.log(`   Test cases:      ${script.tests.length}`);
  console.log(`\n   Generated files:`);
  console.log(`     📄 ${reqPath}`);
  console.log(`     🧪 ${scriptPath}`);
  console.log(`\n   Next steps:`);
  console.log(`     1. Review/edit the generated script: test-scripts/auto-discovered.yaml`);
  console.log(`     2. Run it: npm run run-script -- auto-discovered`);
  console.log('');
}

// ─── Page Analysis ──────────────────────────────────────────────────────

function analyzePage(runner, pageUrl, snapshotOutput) {
  const lines = snapshotOutput.split('\n');
  const page = {
    url: pageUrl,
    title: '',
    name: '',
    forms: [],
    links: [],
    buttons: [],
    inputs: [],
    hasLoginForm: false,
  };

  // Extract page title
  const titleMatch = snapshotOutput.match(/Page Title:\s*(.+)/);
  if (titleMatch) page.title = titleMatch[1].trim();

  // Extract page URL from snapshot
  const urlMatch = snapshotOutput.match(/Page URL:\s*(.+)/);
  if (urlMatch) page.url = urlMatch[1].trim();

  const textInputs = [];
  const buttons = [];
  const links = [];

  for (const rawLine of lines) {
    const line = rawLine.trimStart(); // Trim leading whitespace for matching

    // Find text inputs
    const inputMatch = line.match(/textbox\s+"([^"]+)"\s+\[ref=(e\d+)\]/);
    if (inputMatch) {
      textInputs.push({ name: inputMatch[1], ref: inputMatch[2] });
    }

    // Find buttons
    const btnMatch = line.match(/button\s+"([^"]+)"\s+\[ref=(e\d+)\]/);
    if (btnMatch) {
      buttons.push({ name: btnMatch[1], ref: btnMatch[2] });
    }

    // Find links
    const linkMatch = line.match(/link\s+"([^"]+)"\s+\[ref=(e\d+)\]/);
    if (linkMatch) {
      links.push({ name: linkMatch[1], ref: linkMatch[2], url: null });
    }

    // Extract link URLs
    const urlLineMatch = line.match(/\/url:\s*(.+)/);
    if (urlLineMatch && links.length > 0) {
      const lastLink = links[links.length - 1];
      if (!lastLink.url) {
        lastLink.url = urlLineMatch[1].trim();
      }
    }

    // Find comboboxes/dropdowns
    const selectMatch = line.match(/combobox\s+\[ref=(e\d+)\]/);
    if (selectMatch) {
      page.inputs.push({ type: 'dropdown', ref: selectMatch[1] });
    }
  }

  page.inputs = textInputs;
  page.buttons = buttons;
  page.links = links;

  // Detect login form
  const inputNames = textInputs.map(i => i.name.toLowerCase());
  if ((inputNames.includes('username') || inputNames.includes('email')) &&
      (inputNames.includes('password'))) {
    page.hasLoginForm = true;
    page.forms.push({ type: 'login', fields: textInputs, submit: buttons[0] });
  }

  // Detect other forms (3+ inputs grouped together = form)
  if (!page.hasLoginForm && textInputs.length >= 2) {
    page.forms.push({ type: 'generic', fields: textInputs, submit: buttons.find(b => 
      b.name.toLowerCase().includes('submit') || b.name.toLowerCase().includes('continue') ||
      b.name.toLowerCase().includes('save') || b.name.toLowerCase().includes('send')
    ) || buttons[0] });
  }

  return page;
}

function getPageUrl(snapshotOutput) {
  const match = snapshotOutput.match(/Page URL:\s*(.+)/);
  return match ? match[1].trim() : null;
}

function isSameOrigin(baseUrl, linkUrl) {
  try {
    if (linkUrl.startsWith('#') || linkUrl === '#') return false;
    if (linkUrl.startsWith('/')) return true;
    const base = new URL(baseUrl);
    const link = new URL(linkUrl, baseUrl);
    return base.origin === link.origin;
  } catch { return false; }
}

// ─── Requirements Generation ────────────────────────────────────────────

function generateRequirements(discovery, config) {
  let md = `# Auto-Discovered Requirements\n\n`;
  md += `Application: ${config.app.name}\n`;
  md += `URL: ${config.app.url}\n`;
  md += `Generated: ${new Date().toISOString()}\n\n`;

  // Login
  const loginPages = discovery.pages.filter(p => p.hasLoginForm);
  if (loginPages.length > 0) {
    md += `## Authentication\n`;
    md += `- User can log in with valid credentials\n`;
    md += `- User sees error with invalid credentials\n`;
    md += `- User can log out\n\n`;
  }

  // Pages with content
  const contentPages = discovery.pages.filter(p => !p.hasLoginForm && p.buttons.length > 0);
  for (const page of contentPages) {
    const pageName = page.name || page.title || 'Page';
    md += `## ${pageName}\n`;

    if (page.links.length > 0) {
      md += `- User can navigate to ${pageName}\n`;
    }
    for (const btn of page.buttons.slice(0, 5)) {
      if (btn.name.toLowerCase().includes('add to cart') || btn.name.toLowerCase().includes('add')) {
        md += `- User can add items (${btn.name})\n`;
      } else if (btn.name.toLowerCase().includes('remove')) {
        md += `- User can remove items\n`;
      } else if (btn.name.toLowerCase().includes('checkout') || btn.name.toLowerCase().includes('buy')) {
        md += `- User can proceed to checkout\n`;
      } else if (!btn.name.toLowerCase().includes('menu') && !btn.name.toLowerCase().includes('open')) {
        md += `- User can click "${btn.name}"\n`;
      }
    }

    if (page.forms.length > 0) {
      for (const form of page.forms) {
        if (form.type !== 'login') {
          const fieldNames = form.fields.map(f => f.name).join(', ');
          md += `- User can fill form (${fieldNames}) and submit\n`;
        }
      }
    }
    md += `\n`;
  }

  return md;
}

// ─── Test Script Generation ─────────────────────────────────────────────

function generateTestScript(discovery, config) {
  const script = {
    name: `Auto-Discovered Tests - ${config.app.name}`,
    description: `Auto-generated from site exploration on ${new Date().toISOString().slice(0, 10)}`,
    tests: [],
  };

  let tcNum = 1;
  const defaultCred = Object.keys(config.credentials || {})[0] || '';

  // Login test
  const loginPages = discovery.pages.filter(p => p.hasLoginForm);
  if (loginPages.length > 0 && defaultCred) {
    script.tests.push({
      id: `TC-${String(tcNum++).padStart(3, '0')}`,
      name: 'User can login successfully',
      tags: ['login', 'smoke', 'critical'],
      credential: defaultCred,
      steps: [
        { 'wait-for-load': '' },
        { 'assert-url': getPostLoginUrlHint(discovery) },
      ],
    });

    // Negative login test
    if (config.credentials && Object.keys(config.credentials).find(k => 
      config.credentials[k].username.includes('locked') || config.credentials[k].username.includes('invalid')
    )) {
      const lockedAlias = Object.keys(config.credentials).find(k =>
        config.credentials[k].username.includes('locked') || config.credentials[k].username.includes('invalid')
      );
      script.tests.push({
        id: `TC-${String(tcNum++).padStart(3, '0')}`,
        name: 'Locked/invalid user gets error',
        tags: ['login', 'negative'],
        credential: lockedAlias,
        expect_error: true,
        steps: [{ 'wait-for-load': '' }],
      });
    }
  }

  // Page navigation tests
  const contentPages = discovery.pages.filter(p => !p.hasLoginForm);
  for (const page of contentPages) {
    if (!page.buttons.length && !page.forms.length) continue;

    // Basic page load test
    if (page.url && page.url !== config.app.url) {
      script.tests.push({
        id: `TC-${String(tcNum++).padStart(3, '0')}`,
        name: `${page.name || page.title || 'Page'} loads correctly`,
        tags: ['navigation', 'smoke'],
        credential: defaultCred || undefined,
        steps: [
          { goto: page.url },
          { 'wait-for-load': '' },
          ...(page.title ? [{ 'assert-text': page.title }] : []),
        ],
      });
    }

    // Button interaction tests
    for (const btn of page.buttons.slice(0, 3)) {
      const lower = btn.name.toLowerCase();
      if (lower.includes('menu') || lower.includes('open') || lower.includes('close')) continue;

      const steps = [];
      if (page.url) steps.push({ goto: page.url });
      steps.push({ 'wait-for-load': '' });
      steps.push({ click: btn.name });
      steps.push({ 'wait-for-load': '' });
      steps.push({ screenshot: `after-${btn.name.toLowerCase().replace(/\s+/g, '-')}` });

      script.tests.push({
        id: `TC-${String(tcNum++).padStart(3, '0')}`,
        name: `User can click "${btn.name}" on ${page.name || 'page'}`,
        tags: ['interaction', 'smoke'],
        credential: defaultCred || undefined,
        steps,
      });
    }

    // Form submission tests
    for (const form of page.forms) {
      if (form.type === 'login') continue;
      const steps = [];
      if (page.url) steps.push({ goto: page.url });
      steps.push({ 'wait-for-load': '' });
      for (const field of form.fields) {
        steps.push({ fill: `${field.name} → test-value` });
      }
      steps.push({ screenshot: 'form-filled' });
      if (form.submit) {
        steps.push({ click: form.submit.name });
        steps.push({ 'wait-for-load': '' });
      }
      steps.push({ screenshot: 'form-submitted' });

      script.tests.push({
        id: `TC-${String(tcNum++).padStart(3, '0')}`,
        name: `Submit form on ${page.name || 'page'} (${form.fields.map(f => f.name).join(', ')})`,
        tags: ['form', 'smoke'],
        credential: defaultCred || undefined,
        steps,
      });
    }
  }

  // Logout test
  if (loginPages.length > 0 && defaultCred) {
    script.tests.push({
      id: `TC-${String(tcNum++).padStart(3, '0')}`,
      name: 'User can logout',
      tags: ['login', 'smoke'],
      credential: defaultCred,
      steps: [
        { 'wait-for-load': '' },
        { logout: '' },
        { 'wait-for-load': '' },
      ],
    });
  }

  return script;
}

function getPostLoginUrlHint(discovery) {
  const postLogin = discovery.pages.find(p => !p.hasLoginForm && p.buttons.length > 0);
  if (postLogin && postLogin.url) {
    const urlObj = new URL(postLogin.url);
    return urlObj.pathname.length > 1 ? urlObj.pathname : '/';
  }
  return '/';
}

main().catch(err => {
  console.error(`\n❌ Error: ${err.message}\n`);
  process.exit(1);
});
