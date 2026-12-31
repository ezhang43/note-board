import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { memoryServer, type CollabServer, type Person } from '../store/collab.ts';
import { memoryPublicServer, type PublicPageServer } from '../store/publicServer.ts';

// A pretend sharing server inside `npm run dev` (never in the published site), so editing together
// can be tried and tested without Firebase: open the app with ?demo-user=Alice in one window and
// ?demo-user=Bob in another. Everything is kept in memory until the dev server stops.
//   POST /__collab/call   { who, method, args } → { ok } or { error: { code, message } }
//   GET  /__collab/watch?who=…&what=shares|share|people&id=…   (server-sent events; people also
//        carries the board's comments: { value: { part: 'people' | 'comments', value } })
//   POST /__collab/feedback   { text, uid } → {}   (a demo person's feedback, dropped)

export function devCollabPlugin(): Plugin {
  return {
    name: 'note-board-dev-collab',
    apply: 'serve',
    configureServer(vite) {
      const { server } = memoryServer();
      const { server: pubServer } = memoryPublicServer();
      vite.middlewares.use('/__collab', (req, res) => {
        if (req.method === 'POST' && req.url?.startsWith('/call')) return void call(server, req, res);
        if (req.method === 'GET' && req.url?.startsWith('/watch')) return watch(server, pubServer, req, res);
        if (req.method === 'POST' && req.url?.startsWith('/public-call')) return void publicCall(pubServer, req, res);
        if (req.method === 'GET' && req.url?.startsWith('/public-watch')) return publicWatchOwner(pubServer, req, res);
        if (req.method === 'GET' && req.url?.startsWith('/public-read')) return publicWatchReader(pubServer, req, res);
        // A demo person's feedback (job #69): accepted and dropped.
        if (req.method === 'POST' && req.url?.startsWith('/feedback')) return void res.end('{}');
        res.statusCode = 404;
        res.end();
      });
    },
  };
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((done, fail) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => done(body));
    req.on('error', fail);
  });
}

async function call(server: CollabServer, req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Content-Type', 'application/json');
  try {
    const { who, method, args } = JSON.parse(await readBody(req)) as { who: Person; method: string; args: unknown[] };
    const allowed = ['read', 'write', 'createShare', 'join', 'leave', 'removePerson', 'makeLink', 'linksOff', 'setRole', 'deleteShare', 'stillThere', 'addComment', 'resolveComment', 'deleteComment', 'deleteMyComments'];
    if (!allowed.includes(method)) throw new Error('Unknown call');
    const fn = (server as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[method];
    const ok = await fn(who, ...args);
    res.end(JSON.stringify({ ok: ok ?? null }));
  } catch (e) {
    const err = e as { code?: string; message?: string };
    res.end(JSON.stringify({ error: { code: err.code ?? 'unknown', message: err.message ?? '' } }));
  }
}

function watch(server: CollabServer, pubServer: PublicPageServer, req: IncomingMessage, res: ServerResponse) {
  const q = new URL(req.url ?? '', 'http://dev').searchParams;
  const who = JSON.parse(q.get('who') ?? 'null') as Person;
  const id = q.get('id') ?? '';
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  const send = (msg: unknown) => res.write(`data: ${JSON.stringify(msg)}\n\n`);
  const onChange = (value: unknown) => send({ value });
  const onError = (e: unknown) => send({ error: { code: (e as { code?: string }).code ?? 'unknown' } });
  const what = q.get('what');
  // A person's shares + published lists share one stream, and each shared board's people + comments share one stream
  // (a browser opens at most six HTTP/1.1 connections per origin at once, so two shared boards must not starve saves).
  const stops =
    what === 'shares'
      ? [
          server.watchMyShares(who, (value) => send({ value: { part: 'shares', value } }), onError),
          pubServer.watchMyPublished(who, (value) => send({ value: { part: 'published', value } }), onError),
        ]
      : what === 'share'
        ? [server.watchShare(who, id, onChange, onError)]
        : [server.watchPeople(who, id, (value) => send({ value: { part: 'people', value } }), onError), server.watchComments(who, id, (value) => send({ value: { part: 'comments', value } }), onError)];
  req.on('close', () => stops.forEach((stop) => stop()));
}

async function publicCall(server: PublicPageServer, req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Content-Type', 'application/json');
  try {
    const { who, method, args } = JSON.parse(await readBody(req)) as { who: Person; method: string; args: unknown[] };
    const allowed = ['publish', 'updatePublished', 'setPublishedAllowCopy', 'unpublish', 'readPublished'];
    if (!allowed.includes(method)) throw new Error('Unknown call');
    const ok =
      method === 'readPublished'
        ? await server.readPublished?.(args[0] as string)
        : await (server as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[method](who, ...args);
    res.end(JSON.stringify({ ok: ok ?? null }));
  } catch (e) {
    const err = e as { code?: string; message?: string };
    res.end(JSON.stringify({ error: { code: err.code ?? 'unknown', message: err.message ?? '' } }));
  }
}

function publicWatchOwner(server: PublicPageServer, req: IncomingMessage, res: ServerResponse) {
  const q = new URL(req.url ?? '', 'http://dev').searchParams;
  const who = JSON.parse(q.get('who') ?? 'null') as Person;
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  const send = (msg: unknown) => res.write(`data: ${JSON.stringify(msg)}\n\n`);
  const stop = server.watchMyPublished(
    who,
    (value) => send({ value }),
    (e) => send({ error: { code: (e as { code?: string }).code ?? 'unknown' } }),
  );
  req.on('close', stop);
}

function publicWatchReader(server: PublicPageServer, req: IncomingMessage, res: ServerResponse) {
  const q = new URL(req.url ?? '', 'http://dev').searchParams;
  const pid = q.get('pid') ?? '';
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Robots-Tag': 'noindex, nofollow' });
  const send = (msg: unknown) => res.write(`data: ${JSON.stringify(msg)}\n\n`);
  const stop = server.watchPublic(
    pid,
    (value) => send({ value }),
    (e) => send({ error: { code: (e as { code?: string }).code ?? 'unknown' } }),
  );
  req.on('close', stop);
}
