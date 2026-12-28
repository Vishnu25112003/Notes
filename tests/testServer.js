// Runs the real server against a throwaway in-memory database. Never touches the live one:
// every setting is given here, so nothing is read from server/.env.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { MongoMemoryServer } from 'mongodb-memory-server';

const serverDir = fileURLToPath(new URL('../server/', import.meta.url));
const require = createRequire(serverDir + 'package.json');
const { generate } = require('otplib');
const mongoose = require('mongoose');

export const ORIGIN = 'http://localhost:4173';

export async function startServer({ port = 0 } = {}) {
  port ||= 20000 + Math.floor(Math.random() * 20000);
  const mongo = await MongoMemoryServer.create();
  const uri = mongo.getUri('notespace_test');
  // Stand-ins for the image store (Cloudinary) and the AI (Groq): they count what arrives and give a fixed answer
  const uploads = [];
  let questions = 0;
  const fake = createServer((req, res) => {
    let size = 0;
    req.on('data', d => { size += d.length; });
    req.on('end', () => {
      const ai = req.url.includes('/chat/completions');
      if (ai) questions++; else uploads.push(size);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(ai
        ? { choices: [{ message: { content: '{"answer":"42","solution":"Because."}' } }] }
        : { secure_url: `https://res.cloudinary.com/demo/image/upload/v${uploads.length}/sample.jpg`, result: 'ok' }));
    });
  });
  await new Promise(r => fake.listen(0, '127.0.0.1', r));
  const services = `http://127.0.0.1:${fake.address().port}`;
  const child = spawn(process.execPath, ['--import', new URL('./fake-ai.js', import.meta.url).href, 'src/server.js'], {
    cwd: serverDir,
    env: {
      SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
      NODE_ENV: 'test', PORT: String(port), MONGODB_URI: uri, CLIENT_ORIGIN: ORIGIN,
      TOTP_ENC_KEY: randomBytes(32).toString('base64'), RP_ID: 'localhost', RP_ORIGIN: ORIGIN, TRUST_PROXY: 'true',
      CLOUDINARY_CLOUD_NAME: 'test', CLOUDINARY_API_KEY: 'test', CLOUDINARY_API_SECRET: 'test', GROQ_API_KEY: 'test',
      CLOUDINARY_URL: `cloudinary://test:test@test?upload_prefix=${services}`, FAKE_SERVICES: services,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });

  const base = `http://localhost:${port}/api`;
  for (let i = 0; ; i++) {
    if (await fetch(`${base}/health`).then(r => r.ok, () => false)) break;
    if (child.exitCode !== null || i > 150) throw new Error(`Test server did not start:\n${log}`);
    await new Promise(r => setTimeout(r, 200));
  }
  const db = await mongoose.createConnection(uri).asPromise();

  return {
    base, port, db,
    log: () => log,
    uploads,
    get questions() { return questions; },
    // A code works once per 30 s; forgetting the last one lets a test use the next straight away
    allowCodeReuse: username => db.collection('users').updateOne({ username }, { $set: { totpLastStep: null } }),
    async stop() {
      await db.close();
      child.kill();
      fake.close();
      fake.closeAllConnections();
      await mongo.stop();
    },
  };
}

export const totp = (secret, secondsAgo = 0) => generate({ secret, epoch: Math.floor(Date.now() / 1000) - secondsAgo });

// One signed-in browser: keeps its cookies and returns { status, data }
export function client(base) {
  const jar = new Map();
  const address = `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join('.')}`; // its own share of the request limits, apart from the app under test
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json', Origin: ORIGIN, 'X-Forwarded-For': address,
        Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) {
      const [, name, value] = c.match(/^([^=]+)=([^;]*)/);
      if (value) jar.set(name, value); else jar.delete(name);
    }
    return { status: res.status, data: await res.json().catch(() => null), headers: res.headers };
  };
  return {
    jar,
    get: (p, h) => call('GET', p, undefined, h),
    post: (p, b = {}, h) => call('POST', p, b, h),
    put: (p, b, h) => call('PUT', p, b, h),
    patch: (p, b, h) => call('PATCH', p, b, h),
    delete: (p, b, h) => call('DELETE', p, b, h),
  };
}

export async function register(server, username, headers) {
  const c = client(server.base);
  const { data } = await c.post('/auth/register/totp-setup', { username });
  const res = await c.post('/auth/register/totp-verify', { username, code: await totp(data.secret) }, headers);
  if (res.status !== 200) throw new Error(`Could not register ${username}: ${JSON.stringify(res.data)}`);
  return Object.assign(c, { username, secret: data.secret });
}

export const doc = (...lines) => ({
  type: 'doc',
  content: lines.map(l => (typeof l === 'string' ? { type: 'paragraph', content: [{ type: 'text', text: l }] } : l)),
});
