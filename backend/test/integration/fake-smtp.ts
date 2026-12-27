import { createServer, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';

/** A mail server that delivers nothing. `answer` decides what happens to each message. */
export type Answer = 'accept' | 'hang' | { rcpt?: string; data?: string; delayMs?: number };

export async function startFakeSmtp(answer: (message: number) => Answer) {
  const received: string[] = [];
  const sockets = new Set<Socket>();
  let count = 0;
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    let body: string | null = null;
    let buffer = '';
    let current: Answer = 'accept';
    const say = (line: string) => socket.write(`${line}\r\n`);
    say('220 fake');
    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      for (let end = buffer.indexOf('\r\n'); end >= 0; end = buffer.indexOf('\r\n')) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (body !== null) {
          if (line !== '.') { body += `${line}\n`; continue; }
          const message = body;
          body = null;
          if (current === 'hang') continue;
          const { data, delayMs = 0 } = current === 'accept' ? {} : current;
          setTimeout(() => {
            if (data) return say(data);
            received.push(message);
            say('250 queued');
          }, delayMs);
        } else if (/^(EHLO|HELO)/i.test(line)) say('250 fake');
        else if (/^MAIL/i.test(line)) { current = answer((count += 1)); say('250 ok'); }
        else if (/^RCPT/i.test(line)) say(typeof current === 'object' && current.rcpt ? current.rcpt : '250 ok');
        else if (/^DATA/i.test(line)) { body = ''; say('354 go'); }
        else if (/^QUIT/i.test(line)) { say('221 bye'); socket.end(); }
        else say('250 ok');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `smtp://127.0.0.1:${(server.address() as AddressInfo).port}`,
    received,
    /** Messages that reached the server, whatever became of them. */
    get attempts() { return count; },
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
