import { Buffer } from 'buffer';
import { sha256, type Channel } from './secrets.js';

export type ExchangeMessage = { seq: number; body: Uint8Array };

/** Where members leave sealed messages for each other. The service reads nothing. */
export interface SharedAccountExchange {
  append(channel: Channel, body: Uint8Array): Promise<void>;
  /** One page of messages after `after`. An empty page is the end. */
  read(channel: Channel, after: number): Promise<ExchangeMessage[]>;
  invite(body: Uint8Array): Promise<void>;
  readInvitations(after: number): Promise<ExchangeMessage[]>;
}

export class SharedAccountExchangeError extends Error {
  constructor(
    readonly reason: string,
    readonly httpStatus: number,
  ) {
    super(`Shared account exchange: ${reason}`);
    this.name = 'SharedAccountExchangeError';
  }
}

type Fetcher = typeof globalThis.fetch;

async function refusal(response: Response): Promise<SharedAccountExchangeError> {
  const payload = (await response.json().catch(() => ({}))) as { reason?: unknown };
  const reason = typeof payload.reason === 'string' ? payload.reason : 'unavailable';
  return new SharedAccountExchangeError(reason, response.status);
}

function parseMessages(payload: unknown): ExchangeMessage[] {
  const { messages } = (payload ?? {}) as { messages?: unknown };
  if (!Array.isArray(messages)) {
    throw new SharedAccountExchangeError('bad_answer', 0);
  }
  return messages.map((message: { seq?: unknown; body?: unknown }) => {
    if (!Number.isSafeInteger(message.seq) || typeof message.body !== 'string') {
      throw new SharedAccountExchangeError('bad_answer', 0);
    }
    return { seq: message.seq as number, body: Buffer.from(message.body, 'base64') };
  });
}

function proof(
  channel: Channel,
  action: 'append' | 'read',
  subject: string,
): Record<string, string> {
  const time = Date.now().toString();
  const statement = ['arcane-exchange-v1', action, channel.id, time, subject];
  return {
    'x-exchange-time': time,
    'x-exchange-signature': channel.sign(statement.join('\n')),
  };
}

export function createSharedAccountExchange(input: {
  origin: string;
  fetch?: Fetcher;
}): SharedAccountExchange {
  const base = new URL('/v1', input.origin).href;
  const request = input.fetch ?? globalThis.fetch.bind(globalThis);

  const ask = async (url: string, options: RequestInit): Promise<Response> => {
    try {
      return await request(url, options);
    } catch {
      throw new SharedAccountExchangeError('unavailable', 0);
    }
  };
  const post = async (path: string, body: Uint8Array, headers = {}): Promise<void> => {
    const response = await ask(`${base}/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ body: Buffer.from(body).toString('base64') }),
    });
    if (!response.ok) {
      throw await refusal(response);
    }
  };
  const get = async (path: string, headers = {}): Promise<ExchangeMessage[]> => {
    const response = await ask(`${base}/${path}`, { headers });
    if (!response.ok) {
      throw await refusal(response);
    }
    // Not JSON is refused as any other wrong answer.
    return parseMessages(await response.json().catch(() => ''));
  };

  return {
    append: async (channel, body) => {
      const digest = await sha256(body);
      await post(
        `channels/${channel.id}/messages`,
        body,
        proof(channel, 'append', digest.toString('hex')),
      );
    },
    read: (channel, after) =>
      get(
        `channels/${channel.id}/messages?after=${after}`,
        proof(channel, 'read', String(after)),
      ),
    invite: (body) => post('invitations', body),
    readInvitations: (after) => get(`invitations?after=${after}`),
  };
}

export async function readAll(
  page: (after: number) => Promise<ExchangeMessage[]>,
  after: number,
  take: (message: ExchangeMessage) => Promise<void> | void,
): Promise<number> {
  let last = after;
  for (;;) {
    const messages = await page(last);
    const fresh = messages.filter(({ seq }) => seq > last);
    for (const message of fresh) {
      await take(message);
      last = message.seq;
    }
    if (fresh.length === 0) {
      return last;
    }
  }
}
