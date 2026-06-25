const fs = require('fs');
const path = require('path');
const yaml = require('yaml');
require('dotenv').config();

function loadConfig() {
  const root = path.resolve(__dirname, '..');

  // Load base config
  const baseConfigPath = path.join(root, 'config.yaml');
  if (!fs.existsSync(baseConfigPath)) {
    throw new Error('config.yaml not found in project root');
  }
  let config = yaml.parse(fs.readFileSync(baseConfigPath, 'utf8'));

  // Override with local config if present
  const localConfigPath = path.join(root, 'config.local.yaml');
  if (fs.existsSync(localConfigPath)) {
    const localConfig = yaml.parse(fs.readFileSync(localConfigPath, 'utf8'));
    if (localConfig && typeof localConfig === 'object') {
      config = deepMerge(config, localConfig);
    }
  }

  // Resolve env variables in auth steps
  if (config.auth && config.auth.steps) {
    config.auth.steps = config.auth.steps.map(step => {
      if (step.value && step.value.startsWith('${') && step.value.endsWith('}')) {
        const envKey = step.value.slice(2, -1);
        step.value = process.env[envKey] || '';
      }
      return step;
    });
  }

  // Resolve env variables in credential values (username/password)
  if (config.credentials) {
    for (const alias of Object.keys(config.credentials)) {
      const cred = config.credentials[alias];
      if (cred.username && cred.username.startsWith('${') && cred.username.endsWith('}')) {
        cred.username = process.env[cred.username.slice(2, -1)] || cred.username;
      }
      if (cred.password && cred.password.startsWith('${') && cred.password.endsWith('}')) {
        cred.password = process.env[cred.password.slice(2, -1)] || cred.password;
      }
    }
  }

  // Resolve paths relative to project root
  config.output.test_cases = path.resolve(root, config.output.test_cases);
  config.output.test_results = path.resolve(root, config.output.test_results);
  config.output.screenshots = path.resolve(root, config.output.screenshots);

  if (config.requirements.source === 'file') {
    config.requirements.file.path = path.resolve(root, config.requirements.file.path);
  }

  return config;
}

function deepMerge(target, source) {
  if (!source || typeof source !== 'object') return target;
  if (!target || typeof target !== 'object') return source;
  const result = { ...target };
  for (const key of Object.keys(source)) {
    if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
      result[key] = deepMerge(result[key] || {}, source[key]);
    } else if (source[key] !== undefined && source[key] !== null) {
      result[key] = source[key];
    }
  }
  return result;
}

function ensureDirectories(config) {
  const dirs = [
    config.output.test_cases,
    config.output.test_results,
    config.output.screenshots,
  ];
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

module.exports = { loadConfig, ensureDirectories };
