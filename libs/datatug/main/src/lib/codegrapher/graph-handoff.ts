import { DataGraph } from './data-graph';
/** The graph travels over a checked MessageChannel; only its nonce enters the fragment. */
export function sendDataGraph(
  graph: DataGraph,
  popup: Window,
  receiverOrigin: string,
  signal: AbortSignal,
  host: Window = window,
  isCurrent: () => boolean = () => true,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const session = Array.from(
      crypto.getRandomValues(new Uint8Array(16)),
      (b) => b.toString(16).padStart(2, '0'),
    ).join('');
    const receiver = new URL(receiverOrigin);
    if (receiver.origin !== receiverOrigin) {
      reject(new Error('Invalid CodeGrapher application origin.'));
      return;
    }
    let port: MessagePort | undefined;
    const done = () => {
      clearTimeout(timer);
      clearInterval(closed);
      host.removeEventListener('message', ready);
      signal.removeEventListener('abort', abort);
      port?.close();
    };
    const fail = (message: string) => {
      done();
      reject(new Error(message));
    };
    const abort = () =>
      fail('Project or authorization changed. Open the graph again.');
    const ready = (event: MessageEvent) => {
      if (
        event.origin !== receiverOrigin ||
        event.source !== popup ||
        event.data?.type !== 'codegrapher-ready' ||
        event.data?.session !== session ||
        port
      )
        return;
      if (signal.aborted || !isCurrent()) {
        abort();
        return;
      }
      const channel = new MessageChannel();
      port = channel.port1;
      port.onmessage = (event) => {
        if (
          event.data?.type === 'codegrapher-accepted' &&
          event.data?.session === session
        ) {
          if (!isCurrent()) {
            abort();
            return;
          }
          done();
          resolve();
        }
      };
      port.start();
      popup.postMessage({ type: 'datatug-connect', session }, receiverOrigin, [
        channel.port2,
      ]);
      port.postMessage({ type: 'datatug-graph', session, graph });
    };
    const timer = setTimeout(
      () =>
        fail(
          'CodeGrapher could not complete the handoff. Download the graph and import it there.',
        ),
      30000,
    );
    const closed = setInterval(() => {
      if (!isCurrent()) {
        abort();
        return;
      }
      if (popup.closed)
        fail('CodeGrapher was closed. Reopen it or download the graph.');
    }, 500);
    host.addEventListener('message', ready);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted || !isCurrent()) {
      abort();
      return;
    }
    popup.location.href =
      receiverOrigin +
      '/datatug/import#session=' +
      session +
      '&origin=' +
      encodeURIComponent(host.location.origin);
  });
}
