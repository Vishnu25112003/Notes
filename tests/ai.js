// `npm run ai`: sends two made-up drawings, a sum and a text question, to the REAL Groq with the key in server/.env.
// Uses a little of the Groq allowance. No database, no notes, no live website.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { solveDrawing } from '../server/src/controllers/solveController.js';

assert.ok(process.env.GROQ_API_KEY, 'Add GROQ_API_KEY to server/.env first');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 760, height: 160 } });
try {
  for (const [question, right] of [['12 + 30 =', /^42$/], ['What is the capital of France?', /paris/i]]) {
    await page.setContent(`<body style="margin:40px;font:italic 44px cursive">${question}`);
    const pngBase64 = (await page.screenshot()).toString('base64');
    let status = 200, reply;
    const res = { status(s) { status = s; return res; }, json(r) { reply = r; } };
    await solveDrawing({ body: { pngBase64, auto: true } }, res, e => { throw e; });
    const ok = status === 200 && right.test(reply.answer.trim());
    console.log(`${ok ? '✔' : '✖'} ${question}  ->  ${JSON.stringify(reply)}`);
    if (!ok) process.exitCode = 1;
  }
} finally { await browser.close(); }
