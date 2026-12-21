// A stand-in for an OpenAI-style AI service, so the tests need no key and give the same answers every time.
//
//   POST /__queue     {"replies": ["..."]}  the next answers, in order (an answer is the text the model would write)
//   GET  /__requests  what the app sent, with the pictures left out
//   POST /__reset     forget queued answers and recorded requests
//
// The connection test ("what number is in the picture?") always gets "42". With nothing queued, any other
// request gets a reply that is not JSON, which is what a model that fails to follow the instructions looks like.
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 4390);
let queue = [];
let requests = [];

const readBody = (request) =>
  new Promise((resolve) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });

const send = (response, status, body) => {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
};

/** The words of a request, without the picture data. */
const withoutPictures = (messages) =>
  messages.map((message) => ({
    role: message.role,
    content: typeof message.content === 'string' ? message.content : message.content.map((part) => (part.type === 'text' ? part.text : `[${part.type}]`)).join('\n'),
  }));

createServer(async (request, response) => {
  const { pathname } = new URL(request.url ?? '/', 'http://localhost');
  const body = await readBody(request);

  if (pathname === '/__queue' && request.method === 'POST') {
    queue.push(...JSON.parse(body).replies);
    return send(response, 200, { queued: queue.length });
  }
  if (pathname === '/__requests') return send(response, 200, requests);
  if (pathname === '/__reset') {
    queue = [];
    requests = [];
    return send(response, 200, { ok: true });
  }
  if (pathname === '/__health') return send(response, 200, { ok: true });

  if (pathname.endsWith('/chat/completions') && request.method === 'POST') {
    const parsed = JSON.parse(body);
    const messages = withoutPictures(parsed.messages ?? []);
    const asksForNumber = messages.some((message) => message.content.includes('What number is shown'));
    if (!asksForNumber) requests.push({ at: new Date().toISOString(), messages });
    const content = asksForNumber ? '42' : (queue.shift() ?? 'Sorry, I cannot do that.');
    // A short pause, like a real service, so "reading…" states are on screen long enough to be seen.
    await new Promise((resolve) => setTimeout(resolve, 150));
    return send(response, 200, { choices: [{ message: { content } }] });
  }
  return send(response, 404, { error: 'not found' });
}).listen(port, '127.0.0.1', () => console.log(`fake AI on ${port}`));
