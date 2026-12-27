// `npm run server`: the test server on port 5000 for manual use with the website or the apps. Data is gone on exit.
import { startServer, register, totp } from './testServer.js';

const server = await startServer({ port: 5000 });
const { secret } = await register(server, 'tester');
await server.allowCodeReuse('tester');
console.log(`Test server: ${server.base}\nUser: tester\nCode now: ${await totp(secret)}\nAuthenticator secret: ${secret}\nCtrl+C stops it.`);
process.on('SIGINT', async () => { await server.stop(); process.exit(0); });
