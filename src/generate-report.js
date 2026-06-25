/**
 * Generate a Word document (.docx) test report with before/after screenshots.
 * Reads from the latest run folder (or a specific run ID via CLI arg).
 */
const fs = require('fs');
const path = require('path');
const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
  HeadingLevel, AlignmentType, WidthType, ImageRun } = require('docx');
const { loadConfig, ensureDirectories } = require('./config-loader');

async function main() {
  const config = loadConfig();
  ensureDirectories(config);

  console.log('\n📄 Generating test report (Word document)...\n');

  // Determine which run to report on
  const specifiedRun = process.argv[2]; // optional: pass run ID as CLI arg
  const resultsDir = config.output.test_results;
  let runDir, runId, results;

  if (specifiedRun && fs.existsSync(path.join(resultsDir, specifiedRun))) {
    runDir = path.join(resultsDir, specifiedRun);
    runId = specifiedRun;
  } else {
    // Use latest results
    const latestPath = path.join(resultsDir, 'latest-results.json');
    if (!fs.existsSync(latestPath)) {
      console.error('❌ No test results found. Run "npm run run-tests" first.\n');
      process.exit(1);
    }
    const latest = JSON.parse(fs.readFileSync(latestPath, 'utf8'));
    runDir = latest.runDir;
    runId = latest.runId;
    results = latest.results;
  }

  // Load results from run folder if not already loaded
  if (!results) {
    const resultsPath = path.join(runDir, 'results.json');
    if (!fs.existsSync(resultsPath)) {
      console.error(`❌ Results file not found in: ${runDir}\n`);
      process.exit(1);
    }
    const data = JSON.parse(fs.readFileSync(resultsPath, 'utf8'));
    results = data.results;
  }

  const passed = results.filter(r => r.status === 'PASS').length;
  const failed = results.filter(r => r.status === 'FAIL').length;
  const total = results.length;
  const passRate = ((passed / total) * 100).toFixed(1);

  console.log(`   Run: ${runId}`);
  console.log(`   Results: ${total} tests (${passed} pass, ${failed} fail)\n`);

  // Build document
  const children = [];

  // Title
  children.push(
    new Paragraph({
      text: `${config.app.name} - E2E Test Report`,
      heading: HeadingLevel.TITLE,
      alignment: AlignmentType.CENTER,
    }),
    new Paragraph({
      children: [
        new TextRun({ text: `Run: ${runId}`, italics: true }),
        new TextRun({ text: `  |  Generated: ${new Date().toLocaleString()}`, italics: true }),
      ],
      alignment: AlignmentType.CENTER,
      spacing: { after: 400 },
    }),
  );

  // Summary
  children.push(
    new Paragraph({ text: 'Test Execution Summary', heading: HeadingLevel.HEADING_1 }),
    new Paragraph({ text: '' }),
  );

  const summaryTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      createTableRow(['Metric', 'Value'], true),
      createTableRow(['Application URL', config.app.url]),
      createTableRow(['Run ID', runId]),
      createTableRow(['Total Test Cases', String(total)]),
      createTableRow(['Passed', `${passed} ✅`]),
      createTableRow(['Failed', `${failed} ❌`]),
      createTableRow(['Pass Rate', `${passRate}%`]),
      createTableRow(['Execution Date', new Date().toLocaleString()]),
    ],
  });
  children.push(summaryTable);
  children.push(new Paragraph({ text: '', spacing: { after: 400 } }));

  // Detailed Results
  children.push(
    new Paragraph({ text: 'Detailed Test Results', heading: HeadingLevel.HEADING_1 }),
    new Paragraph({ text: '' }),
  );

  for (const result of results) {
    const statusEmoji = result.status === 'PASS' ? '✅ PASS' : '❌ FAIL';
    const credInfo = result.credential ? ` [Credential: ${result.credential}]` : '';

    children.push(
      new Paragraph({
        text: `${result.id}: ${result.title}${credInfo}`,
        heading: HeadingLevel.HEADING_2,
      }),
    );

    // Details table
    const detailRows = [
      createTableRow(['Field', 'Details'], true),
      createTableRow(['Status', statusEmoji]),
      createTableRow(['Credential', result.credential || '(default)']),
      createTableRow(['Description', result.description || '']),
      createTableRow(['Pre-conditions', result.preconditions || '']),
      createTableRow(['Steps', (result.steps || '').toString().replace(/\n/g, ' | ')]),
      createTableRow(['Expected Result', result.expected || '']),
      createTableRow(['Duration', `${result.duration}ms`]),
      createTableRow(['Timestamp', result.timestamp || '']),
    ];

    if (result.error) {
      detailRows.push(createTableRow(['Error', result.error]));
    }

    children.push(new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: detailRows,
    }));

    // Before screenshot
    const screenshots = result.screenshots || {};
    if (screenshots.before && fs.existsSync(screenshots.before)) {
      children.push(
        new Paragraph({ text: '', spacing: { before: 200 } }),
        new Paragraph({
          children: [new TextRun({ text: '📷 Before Action:', bold: true })],
          spacing: { before: 200 },
        }),
      );
      children.push(createImageParagraph(screenshots.before));
    }

    // After screenshot
    if (screenshots.after && fs.existsSync(screenshots.after)) {
      children.push(
        new Paragraph({ text: '', spacing: { before: 200 } }),
        new Paragraph({
          children: [new TextRun({ text: `📷 After Action (${result.status}):`, bold: true })],
          spacing: { before: 200 },
        }),
      );
      children.push(createImageParagraph(screenshots.after));
    }

    children.push(new Paragraph({ text: '', spacing: { after: 400 } }));
    children.push(new Paragraph({ text: '─'.repeat(50), spacing: { after: 200 } }));
  }

  // Create and save document
  const doc = new Document({
    sections: [{ children }],
    creator: 'Playwright CLI Test Suite',
    title: `${config.app.name} - Test Report - ${runId}`,
    description: 'Automated E2E test execution report with before/after screenshots',
  });

  const filename = `test-report-${runId}.docx`;
  const outputPath = path.join(runDir, filename);
  const buffer = await Packer.toBuffer(doc);
  fs.writeFileSync(outputPath, buffer);

  console.log(`✅ Report saved to: ${outputPath}`);
  console.log(`   ${total} test cases documented with before/after screenshots.\n`);
}

function createTableRow(cells, isHeader = false) {
  return new TableRow({
    children: cells.map((text, index) => {
      return new TableCell({
        children: [
          new Paragraph({
            children: [
              new TextRun({
                text: text || '',
                bold: isHeader || index === 0,
                size: isHeader ? 22 : 20,
              }),
            ],
          }),
        ],
        width: { size: index === 0 ? 25 : 75, type: WidthType.PERCENTAGE },
        shading: isHeader ? { type: 'clear', fill: '2E86AB', color: 'FFFFFF' } : undefined,
      });
    }),
  });
}

function createImageParagraph(imagePath) {
  try {
    const imageBuffer = fs.readFileSync(imagePath);
    return new Paragraph({
      children: [
        new ImageRun({
          data: imageBuffer,
          transformation: { width: 580, height: 326 },
          type: 'png',
        }),
      ],
    });
  } catch (err) {
    return new Paragraph({
      children: [
        new TextRun({ text: `[Screenshot: ${path.basename(imagePath)}]`, italics: true }),
      ],
    });
  }
}

main().catch(err => {
  console.error(`\n❌ Error: ${err.message}\n`);
  process.exit(1);
});
