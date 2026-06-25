/**
 * Fetch requirements from configured source (file, Jira, or Confluence)
 * and output a normalized requirements.md in the requirements/ folder.
 */
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { loadConfig } = require('./config-loader');

async function main() {
  const config = loadConfig();
  const source = config.requirements.source;

  console.log(`\n📋 Fetching requirements from: ${source}\n`);

  let requirements = '';

  switch (source) {
    case 'file':
      requirements = fetchFromFile(config);
      break;
    case 'jira':
      requirements = await fetchFromJira(config);
      break;
    case 'confluence':
      requirements = await fetchFromConfluence(config);
      break;
    default:
      throw new Error(`Unknown requirements source: ${source}`);
  }

  // Save normalized requirements
  const reqDir = path.resolve(__dirname, '..', 'requirements');
  fs.mkdirSync(reqDir, { recursive: true });
  const outPath = path.join(reqDir, 'requirements.md');
  fs.writeFileSync(outPath, requirements, 'utf8');

  console.log(`✅ Requirements saved to: ${outPath}`);
  console.log(`   ${requirements.split('\n').filter(l => l.startsWith('- ')).length} requirement items found.\n`);
}

function fetchFromFile(config) {
  const filePath = config.requirements.file.path;
  if (!fs.existsSync(filePath)) {
    throw new Error(`Requirements file not found: ${filePath}\nCreate it or change the path in config.yaml`);
  }
  return fs.readFileSync(filePath, 'utf8');
}

async function fetchFromJira(config) {
  const { host, project_key, jql } = config.requirements.jira;
  const email = process.env.JIRA_EMAIL;
  const token = process.env.JIRA_API_TOKEN;

  if (!email || !token) {
    throw new Error('JIRA_EMAIL and JIRA_API_TOKEN must be set in .env');
  }

  const auth = Buffer.from(`${email}:${token}`).toString('base64');
  const searchUrl = `${host}/rest/api/3/search`;

  const query = jql || `project = ${project_key} AND type = Story ORDER BY created DESC`;

  console.log(`   JQL: ${query}`);

  const response = await axios.get(searchUrl, {
    headers: {
      'Authorization': `Basic ${auth}`,
      'Accept': 'application/json',
    },
    params: {
      jql: query,
      maxResults: 100,
      fields: 'summary,description,acceptance criteria',
    },
  });

  const issues = response.data.issues || [];
  let md = `# Requirements from Jira (${project_key})\n\n`;
  md += `Fetched: ${new Date().toISOString()}\n\n`;

  for (const issue of issues) {
    const key = issue.key;
    const summary = issue.fields.summary;
    const description = extractJiraDescription(issue.fields.description);
    md += `## ${key}: ${summary}\n\n`;
    if (description) {
      md += `${description}\n\n`;
    }
    md += `---\n\n`;
  }

  return md;
}

function extractJiraDescription(descriptionAdf) {
  if (!descriptionAdf || !descriptionAdf.content) return '';
  // Simple ADF to text converter
  return descriptionAdf.content
    .map(block => {
      if (block.type === 'paragraph' && block.content) {
        return block.content.map(node => node.text || '').join('');
      }
      if (block.type === 'bulletList' && block.content) {
        return block.content.map(item => {
          const text = item.content?.[0]?.content?.[0]?.text || '';
          return `- ${text}`;
        }).join('\n');
      }
      return '';
    })
    .filter(Boolean)
    .join('\n\n');
}

async function fetchFromConfluence(config) {
  const { host, space_key, page_id } = config.requirements.confluence;
  const email = process.env.CONFLUENCE_EMAIL;
  const token = process.env.CONFLUENCE_API_TOKEN;

  if (!email || !token) {
    throw new Error('CONFLUENCE_EMAIL and CONFLUENCE_API_TOKEN must be set in .env');
  }

  const auth = Buffer.from(`${email}:${token}`).toString('base64');

  let url;
  if (page_id) {
    url = `${host}/wiki/api/v2/pages/${page_id}?body-format=storage`;
  } else {
    // Search for pages in the space
    url = `${host}/wiki/api/v2/spaces/${space_key}/pages?limit=25`;
  }

  const response = await axios.get(url, {
    headers: {
      'Authorization': `Basic ${auth}`,
      'Accept': 'application/json',
    },
  });

  let md = `# Requirements from Confluence\n\n`;
  md += `Space: ${space_key} | Fetched: ${new Date().toISOString()}\n\n`;

  if (page_id) {
    const page = response.data;
    md += `## ${page.title}\n\n`;
    md += stripHtml(page.body?.storage?.value || 'No content');
  } else {
    const pages = response.data.results || [];
    for (const page of pages) {
      md += `## ${page.title}\n\n`;
      // Fetch individual page content
      const pageResp = await axios.get(
        `${host}/wiki/api/v2/pages/${page.id}?body-format=storage`,
        { headers: { 'Authorization': `Basic ${auth}`, 'Accept': 'application/json' } }
      );
      md += stripHtml(pageResp.data.body?.storage?.value || '') + '\n\n---\n\n';
    }
  }

  return md;
}

function stripHtml(html) {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<li>/gi, '- ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

main().catch(err => {
  console.error(`\n❌ Error: ${err.message}\n`);
  process.exit(1);
});
