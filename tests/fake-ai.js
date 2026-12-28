// Loaded into the test server only: AI requests go to the stand-in in testServer.js, never to the real service
const real = globalThis.fetch;
globalThis.fetch = (url, options) => real(String(url).replace('https://api.groq.com', process.env.FAKE_SERVICES), options);
