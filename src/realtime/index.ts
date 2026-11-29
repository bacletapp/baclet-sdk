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
}

export function subscribeSnapshot<T>(
  options: SubscribeSnapshotOptions<T>,
): () => void {
  const query = new URLSearchParams(options.params ?? {});
  query.set("path", options.path);
  query.set("publishableKey", options.publishableKey);

  if (typeof EventSource !== "undefined") {
    let closed = false;
    let source: EventSource | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let last = "";

    const startPolling = () => {
      if (pollTimer || closed) return;
      const poll = async () => {
        try {
          const value = await options.fetchSnapshot();
          const serialized = JSON.stringify(value);
          if (serialized !== last) {
            last = serialized;
            options.onSnapshot(value);
          }
        } catch (error) {
          options.onError?.(error);
        }
      };

      void poll();
      pollTimer = setInterval(poll, options.pollIntervalMs ?? 2500);
    };

    void options
      .getToken?.()
      .then((token) => {
        if (closed) return;
        if (token) query.set("token", token);
        source = new EventSource(
          `${options.apiUrl}/v1/projects/${options.projectID}/database/events?${query.toString()}`,
        );
        source.addEventListener("snapshot", (event) => {
          try {
            const value = JSON.parse((event as MessageEvent<string>).data) as T;
            const serialized = JSON.stringify(value);
            if (serialized !== last) {
              last = serialized;
              options.onSnapshot(value);
            }
          } catch (error) {
            options.onError?.(error);
          }
        });
        source.onerror = (error) => {
          options.onError?.(error);
          source?.close();
          source = null;
          startPolling();
        };
      })
      .catch((error) => {
        options.onError?.(error);
        startPolling();
      });

    return () => {
      closed = true;
      source?.close();
      if (pollTimer) clearInterval(pollTimer);
    };
  }

  let closed = false;
  let last = "";

  const poll = async () => {
    if (closed) return;
    try {
      const value = await options.fetchSnapshot();
      const serialized = JSON.stringify(value);
      if (serialized !== last) {
        last = serialized;
        options.onSnapshot(value);
      }
    } catch (error) {
      options.onError?.(error);
    }
  };

  void poll();
  const timer = setInterval(poll, options.pollIntervalMs ?? 2500);

  return () => {
    closed = true;
    clearInterval(timer);
  };
}
