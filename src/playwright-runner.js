/**
 * Playwright CLI wrapper - handles browser interaction through the CLI.
 */
const { execSync, spawnSync } = require('child_process');
const path = require('path');

class PlaywrightRunner {
  constructor(config) {
    this.config = config;
    this.isOpen = false;
    // Use the local bin directly to avoid npx cold-start overhead
    this.binPath = path.resolve(__dirname, '..', 'node_modules', '.bin', 'playwright-cli');
    this.cwd = path.resolve(__dirname, '..');
  }

  exec(command, options = {}) {
    const timeout = options.timeout || this.config.browser.timeout || 30000;
    const result = spawnSync(this.binPath, command.split(' '), {
      cwd: this.cwd,
      timeout,
      encoding: 'utf8',
      shell: true,
      windowsHide: true,
    });

    const stdout = (result.stdout || '').trim();
    const stderr = (result.stderr || '').trim();

    // Consider success if we got meaningful playwright output
    if (stdout && (stdout.includes('###') || stdout.includes('Browser') || stdout.includes('closed'))) {
      return { success: true, output: stdout };
    }

    if (result.status === 0) {
      return { success: true, output: stdout };
    }

    return { success: false, output: stdout, error: stderr || `Exit code: ${result.status}` };
  }

  /**
   * Execute a raw command string (for commands with quotes or special chars)
   */
  execRaw(commandStr, options = {}) {
    const timeout = options.timeout || this.config.browser.timeout || 30000;
    const result = spawnSync(`${this.binPath} ${commandStr}`, [], {
      cwd: this.cwd,
      timeout,
      encoding: 'utf8',
      shell: true,
      windowsHide: true,
    });

    const stdout = (result.stdout || '').trim();
    const stderr = (result.stderr || '').trim();

    if (stdout && (stdout.includes('###') || stdout.includes('Browser') || stdout.includes('closed'))) {
      return { success: true, output: stdout };
    }

    if (result.status === 0) {
      return { success: true, output: stdout };
    }

    return { success: false, output: stdout, error: stderr || `Exit code: ${result.status}` };
  }

  open(url) {
    const headed = this.config.browser.headed ? '--headed' : '';
    const result = this.execRaw(`open ${url} ${headed}`.trim());
    if (result.success) {
      this.isOpen = true;
    }
    return result;
  }

  snapshot() {
    return this.exec('snapshot');
  }

  screenshot(target) {
    const cmd = target ? `screenshot ${target}` : 'screenshot';
    return this.exec(cmd);
  }

  click(target) {
    return this.exec(`click ${target}`);
  }

  fill(target, value) {
    return this.execRaw(`fill ${target} "${value}"`);
  }

  type(text) {
    return this.execRaw(`type "${text}"`);
  }

  press(key) {
    return this.exec(`press ${key}`);
  }

  select(target, value) {
    return this.execRaw(`select ${target} "${value}"`);
  }

  check(target) {
    return this.exec(`check ${target}`);
  }

  goto(url) {
    return this.execRaw(`goto ${url}`);
  }

  /**
   * Wait for page to fully load by taking a snapshot and verifying content stabilizes.
   * Uses a simple snapshot-based approach — if the snapshot is non-empty, page is loaded.
   */
  waitForLoad() {
    // Take a snapshot — playwright-cli waits for the page to be ready before responding
    const snap = this.snapshot();
    // If the page is still loading, take another snapshot to let it settle
    if (snap.success && snap.output && snap.output.length < 100) {
      this.snapshot();
    }
    return snap;
  }

  close() {
    if (this.isOpen) {
      const result = this.exec('close');
      this.isOpen = false;
      return result;
    }
    return { success: true, output: 'Browser already closed' };
  }

  /**
   * Extract element refs from snapshot output.
   * Returns a map of accessible names/roles to their refs.
   */
  parseSnapshot(snapshotOutput) {
    const refs = {};
    const lines = snapshotOutput.split('\n');
    for (const line of lines) {
      // Match patterns like: textbox "Username" [ref=e11]
      const match = line.match(/(?:(\w+)\s+)?"([^"]+)"\s+\[ref=(e\d+)\]/);
      if (match) {
        const [, role, name, ref] = match;
        refs[name] = { ref, role: role || 'generic' };
      }
      // Match patterns like: button "Login" [ref=e15]
      const buttonMatch = line.match(/(\w+)\s+"([^"]+)"\s+\[ref=(e\d+)\]/);
      if (buttonMatch && !refs[buttonMatch[2]]) {
        refs[buttonMatch[2]] = { ref: buttonMatch[3], role: buttonMatch[1] };
      }
    }
    return refs;
  }

  /**
   * Find element ref by name (fuzzy match).
   */
  findRef(snapshotOutput, name) {
    const refs = this.parseSnapshot(snapshotOutput);
    // Exact match first
    if (refs[name]) return refs[name].ref;
    // Case-insensitive match
    const lower = name.toLowerCase();
    for (const [key, val] of Object.entries(refs)) {
      if (key.toLowerCase() === lower) return val.ref;
      if (key.toLowerCase().includes(lower)) return val.ref;
    }
    return null;
  }

  /**
   * Perform authentication steps from config (default credentials).
   */
  authenticate() {
    const { auth } = this.config;
    if (!auth.enabled) return { success: true };

    const loginUrl = auth.login_url || this.config.app.url;
    
    // Navigate to login
    let result = this.goto(loginUrl);
    if (!result.success) return result;

    // Get snapshot to find elements
    const snap = this.snapshot();
    if (!snap.success) return snap;

    // Execute auth steps
    for (const step of auth.steps) {
      const ref = this.findRef(snap.output, step.target);
      if (!ref) {
        return { success: false, error: `Could not find element: "${step.target}"` };
      }

      switch (step.action) {
        case 'fill':
          result = this.fill(ref, step.value);
          break;
        case 'click':
          result = this.click(ref);
          break;
        case 'type':
          result = this.type(step.value);
          break;
        case 'check':
          result = this.check(ref);
          break;
        default:
          return { success: false, error: `Unknown auth action: ${step.action}` };
      }

      if (!result.success) return result;
    }

    return { success: true };
  }

  /**
   * Login with a named credential alias from config.credentials.
   * @param {string} alias - The credential alias (e.g., "pawan1", "standard_user")
   * @returns {{ success: boolean, error?: string }}
   */
  loginAs(alias) {
    const credentials = this.config.credentials || {};
    const cred = credentials[alias];

    if (!cred) {
      return { success: false, error: `Credential alias "${alias}" not found in config.yaml credentials section. Available: ${Object.keys(credentials).join(', ')}` };
    }

    const loginUrl = this.config.auth.login_url || this.config.app.url;

    // Navigate to login page
    let result = this.goto(loginUrl);
    if (!result.success) return result;

    // Get snapshot
    const snap = this.snapshot();
    if (!snap.success) return snap;

    // Find login form fields using auth.steps config for field targets
    const steps = this.config.auth.steps || [];
    const usernameTarget = steps.find(s => s.target.toLowerCase().includes('user') || s.target.toLowerCase().includes('email'));
    const passwordTarget = steps.find(s => s.target.toLowerCase().includes('pass'));
    const submitTarget = steps.find(s => s.action === 'click');

    const usernameFieldName = usernameTarget ? usernameTarget.target : 'Username';
    const passwordFieldName = passwordTarget ? passwordTarget.target : 'Password';
    const submitButtonName = submitTarget ? submitTarget.target : 'Login';

    const usernameRef = this.findRef(snap.output, usernameFieldName);
    const passwordRef = this.findRef(snap.output, passwordFieldName);
    const submitRef = this.findRef(snap.output, submitButtonName);

    if (!usernameRef) return { success: false, error: `Could not find username field "${usernameFieldName}" on page` };
    if (!passwordRef) return { success: false, error: `Could not find password field "${passwordFieldName}" on page` };
    if (!submitRef) return { success: false, error: `Could not find submit button "${submitButtonName}" on page` };

    // Fill credentials
    result = this.fill(usernameRef, cred.username);
    if (!result.success) return result;

    result = this.fill(passwordRef, cred.password);
    if (!result.success) return result;

    // Submit
    result = this.click(submitRef);
    if (!result.success) return result;

    return { success: true, output: `Logged in as "${alias}" (${cred.username})` };
  }

  /**
   * Logout using the configured logout steps.
   * @returns {{ success: boolean, error?: string }}
   */
  logout() {
    const logoutSteps = this.config.auth.logout_steps;
    if (!logoutSteps || logoutSteps.length === 0) {
      // Fallback: navigate to login URL to force logout
      return this.goto(this.config.auth.login_url || this.config.app.url);
    }

    let snap = this.snapshot();
    if (!snap.success) return snap;

    // If we're already on the login page, logout is already done
    if (snap.output.includes('Username') && snap.output.includes('Password')) {
      return { success: true, output: 'Already on login page' };
    }

    let result;
    for (const step of logoutSteps) {
      let ref = this.findRef(snap.output, step.target);
      if (!ref) {
        // Take a fresh snapshot in case the page changed (e.g., menu opened)
        snap = this.snapshot();
        if (!snap.success) return snap;
        ref = this.findRef(snap.output, step.target);
        if (!ref) {
          // Try alternative: navigate directly to login URL as fallback
          const loginUrl = this.config.auth.login_url || this.config.app.url;
          return this.goto(loginUrl);
        }
      }

      result = this._executeStep(step, ref);
      if (!result.success) return result;

      // Re-snapshot after each step (menus may have opened, page may have changed)
      snap = this.snapshot();
    }

    return { success: true, output: 'Logged out successfully' };
  }

  /**
   * Execute a single auth/logout step.
   */
  _executeStep(step, ref) {
    switch (step.action) {
      case 'fill':
        return this.fill(ref, step.value || '');
      case 'click':
        return this.click(ref);
      case 'type':
        return this.type(step.value || '');
      case 'check':
        return this.check(ref);
      default:
        return { success: false, error: `Unknown action: ${step.action}` };
    }
  }

  /**
   * Get all available credential aliases.
   */
  getCredentialAliases() {
    return Object.keys(this.config.credentials || {});
  }

  /**
   * Get credential info by alias.
   */
  getCredential(alias) {
    return (this.config.credentials || {})[alias] || null;
  }

  /**
   * Get screenshot path from CLI output.
   */
  extractScreenshotPath(output) {
    const match = output.match(/\[Screenshot[^\]]*\]\(([^)]+)\)/);
    return match ? match[1] : null;
  }
}

module.exports = { PlaywrightRunner };
