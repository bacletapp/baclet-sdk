import { BacletError } from "../index.js";
import type { BacletClient } from "../index.js";
import { readEvents, type EventStream } from "../platform.js";

type Row = Record<string, unknown>;

/** A list, a row or a room that somebody follows. */
export interface Followed {
  kind: "rows" | "presence";
  path: string;
  params?: Record<string, string>;
}

export interface Follower {
  /** Gets everything there is, each time that something changed. */
  onData: (data: Row[]) => void;
  onError: (error: BacletError) => void;
  /** Asks for the data once. Used while there is no connection. */
  poll: () => Promise<void>;
}

interface RowChanges {
  set: Row[];
  at: number[];
  remove: string[];
}

interface Subscription {
  id: string;
  what: Followed;
  followers: Set<Follower>;
  data: Row[] | null;
  /** Names what `data` holds, so the server does not send it again. */
  hash?: string;
  /** The stream that brought `data`. A change from another one would not fit. */
  from: object | null;
  trouble: string;
}

const FIRST_RETRY_MS = 1000;
const LAST_RETRY_MS = 30_000;
const POLL_MS = 5000;
/** Screens open several lists at the same moment. They go into one request. */
const GATHER_MS = 30;
/** A list that nobody follows any more costs little, so the stream is not opened again for it at once. */
const TIDY_MS = 20_000;
/** React apps let go of a list and take it up again when they draw. */
const LINGER_MS = 300;
/** The server says something every 25 seconds. */
const SILENCE_MS = 45_000;
/** The most that one connection follows. */
const MOST = 100;

/** Puts changed rows at their new positions. The others keep their order. */
function applyChanges(rows: Row[], changes: RowChanges): Row[] {
  const gone = new Set([...changes.remove, ...changes.set.map((row) => String(row.key))]);
  const next = rows.filter((row) => !gone.has(String(row.key)));
  changes.set.forEach((row, index) => next.splice(changes.at[index], 0, row));
  return next;
}

/** Waiting must not keep a script from ending. */
function later(work: () => void, ms: number): ReturnType<typeof setTimeout> {
  const timer = setTimeout(work, ms);
  (timer as { unref?: () => void }).unref?.();
  return timer;
}

/**
 * One connection for everything that an app follows. Browsers and phones open only a few connections
 * to one address, so an app with a connection per list would stop loading.
 *
 * The app says what it follows when it connects. To follow something else it connects again, says what
 * it has already, and gets only what is new.
 */
class Live {
  private readonly subscriptions = new Map<string, Subscription>();
  private readonly device = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  private stream: EventStream | null = null;
  private attempt = 0;
  private count = 0;
  private retryMs = FIRST_RETRY_MS;
  private openTimer: ReturnType<typeof setTimeout> | null = null;
  private openAt = 0;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private silence: ReturnType<typeof setTimeout> | null = null;
  private forgetUser: (() => void) | null = null;
  private user: string | null | undefined;

  constructor(private readonly client: BacletClient) {}

  hasRoomFor(name: string): boolean {
    return this.subscriptions.has(name) || this.subscriptions.size < MOST;
  }

  follow(name: string, what: Followed, follower: Follower): () => void {
    let subscription = this.subscriptions.get(name);
    if (!subscription) {
      this.count += 1;
      subscription = { id: String(this.count), what, followers: new Set(), data: null, from: null, trouble: "" };
      this.subscriptions.set(name, subscription);
      this.openIn(this.stream ? GATHER_MS : 0);
    }
    const mine = subscription;
    mine.followers.add(follower);
    if (mine.data) {
      void Promise.resolve().then(() => {
        if (mine.followers.has(follower) && mine.data) follower.onData(mine.data);
      });
    }
    this.forgetUser ??= this.client.onAuthStateChanged((session) => this.signedInAs(session?.user.id ?? null));
    if (this.pollTimer) void follower.poll();
    return () => {
      if (!mine.followers.delete(follower) || mine.followers.size) return;
      later(() => {
        if (mine.followers.size || this.subscriptions.get(name) !== mine) return;
        this.subscriptions.delete(name);
        if (this.subscriptions.size) this.openIn(TIDY_MS);
        else this.close();
      }, LINGER_MS);
    };
  }

  /** Tries at once, for example because the device is online again. */
  wake(): void {
    if (!this.stream && this.subscriptions.size) this.openIn(0);
  }

  private signedInAs(user: string | null): void {
    if (this.user === undefined || this.user === user) return;
    this.user = user;
    // Nothing of the last person may stay, and nothing more of theirs may arrive.
    for (const subscription of this.subscriptions.values()) {
      subscription.data = null;
      subscription.hash = undefined;
      subscription.from = null;
    }
    this.drop();
    this.retryMs = FIRST_RETRY_MS;
    this.openIn(0);
  }

  private openIn(ms: number): void {
    const at = Date.now() + ms;
    if (this.openTimer && this.openAt <= at) return;
    if (this.openTimer) clearTimeout(this.openTimer);
    this.openAt = at;
    // Somebody waits for the first rows, so this one may keep a script going.
    this.openTimer = setTimeout(() => {
      this.openTimer = null;
      void this.open();
    }, ms);
  }

  private async open(): Promise<void> {
    if (!this.subscriptions.size) return;
    this.attempt += 1;
    const attempt = this.attempt;
    const current = () => attempt === this.attempt && this.subscriptions.size > 0;
    let token = this.client.secretKey;
    let user: string | null = null;
    try {
      if (!token) {
        const session = await this.client.getSession();
        token = session?.tokens.access_token;
        user = session?.user.id ?? null;
      }
    } catch {
      if (current()) this.failed();
      return;
    }
    if (!current()) return;
    this.user = user;
    const byID = new Map<string, Subscription>();
    const has = new Map<string, string | undefined>();
    const follow = [...this.subscriptions.values()].map((subscription) => {
      const { id, what, hash } = subscription;
      byID.set(id, subscription);
      has.set(id, hash);
      const { desc, limit, ...params } = what.params ?? {};
      return { ...params, id, kind: what.kind, path: what.path, desc: desc === "true", ...(limit ? { limit: Number(limit) } : {}), ...(hash ? { have: hash } : {}) };
    });
    const headers: Record<string, string> = { "Content-Type": "application/json", "X-Baclet-Publishable-Key": this.client.publishableKey };
    if (token) headers.Authorization = `Bearer ${token}`;
    const url = `${this.client.apiUrl}/v1/projects/${this.client.projectID}/live`;
    const body = JSON.stringify({ connection: this.device, follow });
    const stream = (this.client.platform?.openStream ?? this.client.openStream)(url, headers, body);
    const last = this.stream;
    this.stream = stream;
    let opened = false;
    const on = (name: string, handle: (subscription: Subscription, message: Record<string, unknown>) => void) =>
      stream.addEventListener(name, (event) => {
        if (this.stream !== stream) return;
        const message = JSON.parse(event.data) as Record<string, unknown>;
        const subscription = byID.get(String(message.id));
        this.retryMs = FIRST_RETRY_MS;
        if (subscription?.followers.size) handle(subscription, message);
      });
    const deliver = (subscription: Subscription, data: Row[], hash?: string) => {
      subscription.data = data;
      subscription.hash = hash;
      subscription.from = stream;
      subscription.trouble = "";
      for (const follower of [...subscription.followers]) follower.onData(data);
    };
    const again = (subscription: Subscription) => {
      subscription.hash = undefined;
      this.openIn(0);
    };
    on("rows", (subscription, message) => deliver(subscription, message.rows as Row[], message.hash as string));
    on("presence", (subscription, message) => deliver(subscription, message.people as Row[]));
    on("same", (subscription) => {
      // The last stream may have brought something newer while this one was on its way.
      if (!subscription.data || subscription.hash !== has.get(subscription.id)) again(subscription);
      else deliver(subscription, subscription.data, subscription.hash);
    });
    on("changes", (subscription, message) => {
      if (!subscription.data || subscription.from !== stream) again(subscription);
      else deliver(subscription, applyChanges(subscription.data, message.changes as RowChanges), message.hash as string);
    });
    on("refused", (subscription, message) => {
      subscription.hash = undefined;
      subscription.data = null;
      const detail = String(message.detail);
      if (subscription.trouble === detail) return;
      subscription.trouble = detail;
      const error = new BacletError(detail, Number(message.status));
      for (const follower of [...subscription.followers]) follower.onError(error);
    });
    const heard = () => {
      if (this.stream !== stream) return;
      if (!opened) {
        opened = true;
        last?.close();
        this.stopPolling();
      }
      this.expectWithin(SILENCE_MS);
    };
    stream.onactivity = heard;
    stream.onerror = () => {
      if (this.stream !== stream) return;
      last?.close();
      this.failed();
    };
    this.expectWithin(SILENCE_MS / 2);
  }

  /** A connection that says nothing for this long is dead, whatever the network claims. */
  private expectWithin(ms: number): void {
    if (this.silence) clearTimeout(this.silence);
    this.silence = later(() => this.failed(), ms);
  }

  private drop(): void {
    this.attempt += 1;
    const stream = this.stream;
    this.stream = null;
    if (this.silence) clearTimeout(this.silence);
    stream?.close();
  }

  private failed(): void {
    this.drop();
    if (!this.subscriptions.size) return;
    // A session ends its stream when it is renewed. That is routine, and over before asking is worth it.
    if (this.retryMs > FIRST_RETRY_MS) this.startPolling();
    else for (const { data, followers } of this.subscriptions.values()) if (!data) for (const follower of followers) void follower.poll();
    this.openIn(this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, LAST_RETRY_MS);
  }

  private startPolling(): void {
    if (this.pollTimer) return;
    const all = () => {
      for (const { followers } of this.subscriptions.values()) for (const follower of followers) void follower.poll();
    };
    all();
    this.pollTimer = setInterval(all, POLL_MS);
  }

  private stopPolling(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  private close(): void {
    this.drop();
    this.stopPolling();
    if (this.openTimer) clearTimeout(this.openTimer);
    this.openTimer = null;
    this.forgetUser?.();
    this.forgetUser = null;
    this.user = undefined;
    this.retryMs = FIRST_RETRY_MS;
  }
}

const connections = new Map<BacletClient, Live[]>();

/** Follows something through the app's shared connection until the returned function is called. */
export function follow(client: BacletClient, what: Followed, follower: Follower): () => void {
  const name = JSON.stringify([what.kind, what.path, what.params ?? {}]);
  const lives = connections.get(client) ?? [];
  connections.set(client, lives);
  let live = lives.find((one) => one.hasRoomFor(name));
  if (!live) lives.push((live = new Live(client)));
  return live.follow(name, what, follower);
}

/** Server-sent events over fetch, which can send headers and a body. EventSource can do neither. */
export function openFetchStream(send: typeof fetch): (url: string, headers: Record<string, string>, body?: string) => EventStream {
  return (url, headers, body) => {
    const controller = new AbortController();
    const handlers = new Map<string, (event: { data: string }) => void>();
    const stream: EventStream = {
      onerror: null,
      addEventListener: (name, handler) => {
        handlers.set(name, handler);
      },
      close: () => controller.abort(),
    };
    const read = async () => {
      const response = await send(url, { method: body === undefined ? "GET" : "POST", headers: { ...headers, Accept: "text/event-stream" }, body, signal: controller.signal, cache: "no-store" });
      if (!response.ok || !response.body || !response.headers.get("Content-Type")?.includes("text/event-stream")) {
        void response.body?.cancel().catch(() => {});
        return;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const receive = readEvents((name, data) => handlers.get(name)?.({ data }));
      for (;;) {
        const { done, value } = await reader.read();
        if (done || controller.signal.aborted) return;
        stream.onactivity?.();
        receive(decoder.decode(value, { stream: true }));
      }
    };
    const ended = () => {
      if (controller.signal.aborted) return;
      controller.abort();
      stream.onerror?.();
    };
    void read().then(ended, ended);
    return stream;
  };
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("online", () => {
    for (const lives of connections.values()) for (const live of lives) live.wake();
  });
}
