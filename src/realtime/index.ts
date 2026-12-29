export interface SubscribeSnapshotOptions<T> {
  apiUrl: string;
  projectID: string;
  publishableKey: string;
  path: string;
  params?: Record<string, string>;
  getToken?: () => Promise<string | null>;
  onSnapshot: (value: T) => void;
  onError?: (error: unknown) => void;
  fetchSnapshot: () => Promise<T>;
  pollIntervalMs?: number;
  /** Skip the event stream, which cannot carry a secret key safely. */
  pollOnly?: boolean;
  /** Turn a streamed message into a snapshot. By default the message is the snapshot. */
  parse?: (message: unknown) => T | Promise<T>;
  /** Turn a message that holds only changed rows into a snapshot. Asks the server for such messages. */
  parseChanges?: (message: unknown) => T | Promise<T>;
  /** The stream's path under the project, `database/events` by default. */
  endpoint?: string;
  /** The name of the stream's messages, `snapshot` by default. */
  event?: string;
}

const FIRST_RETRY_MS = 1000;
const LAST_RETRY_MS = 30_000;

/**
 * Streams changes, and polls only while the stream is down. The stream ends whenever an access
 * token expires, so reconnecting with a fresh token is routine, not an error.
 */
export function subscribeSnapshot<T>(options: SubscribeSnapshotOptions<T>): () => void {
  let closed = false;
  let last = "";
  let queue: Promise<void> = Promise.resolve();
  let retryMs = FIRST_RETRY_MS;
  let source: EventSource | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const deliver = (value: T) => {
    if (closed) return;
    const serialized = JSON.stringify(value);
    if (serialized === last) return;
    last = serialized;
    options.onSnapshot(value);
  };

  const poll = async () => {
    try {
      deliver(await options.fetchSnapshot());
    } catch (error) {
      if (!closed) options.onError?.(error);
    }
  };

  const startPolling = () => {
    if (pollTimer || closed) return;
    void poll();
    pollTimer = setInterval(() => void poll(), options.pollIntervalMs ?? 2500);
  };

  const stopPolling = () => {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  };

  const connect = async () => {
    let token: string | null = null;
    try {
      token = (await options.getToken?.()) ?? null;
    } catch {
      disconnected();
      return;
    }
    if (closed) return;
    const query = new URLSearchParams(options.params ?? {});
    query.set("path", options.path);
    query.set("publishableKey", options.publishableKey);
    if (token) query.set("token", token);
    if (options.parseChanges) query.set("changes", "1");
    source = new EventSource(
      `${options.apiUrl}/v1/projects/${options.projectID}/${options.endpoint ?? "database/events"}?${query.toString()}`,
    );
    const receive = (parse?: (message: unknown) => T | Promise<T>) => (event: Event) => {
      retryMs = FIRST_RETRY_MS;
      stopPolling();
      // One at a time and in order, because each change builds on the rows before it.
      queue = queue.then(async () => {
        try {
          const message: unknown = JSON.parse((event as MessageEvent<string>).data);
          deliver(parse ? await parse(message) : (message as T));
        } catch (error) {
          if (!closed) options.onError?.(error);
        }
      });
    };
    source.addEventListener(options.event ?? "snapshot", receive(options.parse));
    if (options.parseChanges) source.addEventListener("changes", receive(options.parseChanges));
    source.onerror = disconnected;
  };

  const disconnected = () => {
    source?.close();
    source = null;
    if (closed || retryTimer) return;
    // A routine reconnect finishes before polling is worth starting.
    if (retryMs > FIRST_RETRY_MS) startPolling();
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!closed) void connect();
    }, retryMs);
    retryMs = Math.min(retryMs * 2, LAST_RETRY_MS);
  };

  if (options.pollOnly || typeof EventSource === "undefined") startPolling();
  else void connect();

  return () => {
    closed = true;
    source?.close();
    stopPolling();
    if (retryTimer) clearTimeout(retryTimer);
  };
}
