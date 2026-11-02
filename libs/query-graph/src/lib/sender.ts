import {
  QUERY_GRAPH_HANDSHAKE_MS,
  QUERY_GRAPH_HEARTBEAT_MS,
  QUERY_GRAPH_LEASE_MS,
  queryGraphText,
  validateQueryGraphMessage,
  type QueryGraph,
} from './protocol/query-graph';

export type QueryGraphSenderStatus =
  'connecting' | 'ready' | 'closed' | 'failed';
export interface QueryGraphPresentation {
  readonly locale: 'en' | 'ru';
  readonly theme: 'light' | 'dark';
}
export interface QueryGraphSenderOptions extends QueryGraphPresentation {
  readonly graph: QueryGraph;
  readonly mode: 'embed' | 'open';
  readonly peer: () => Window | null;
  readonly isCurrent?: () => boolean;
}
export interface QueryGraphSenderHandle {
  readonly url: string;
  revoke(): void;
}

/** Finite development origins are selected by this host's own origin only. */
export function queryGraphReceiverOrigin(origin: string): string {
  if (origin === 'https://querydock.run' || origin === 'https://datatug.app')
    return 'https://codegrapher.dev';
  if (origin === 'http://127.0.0.1:4173' || origin === 'http://127.0.0.1:4174')
    return 'http://127.0.0.1:4175';
  throw new Error('Query graph sharing is unavailable on this origin.');
}

/** One checked peer/port receives one immutable graph; later traffic is lifecycle only. */
export class QueryGraphSender implements QueryGraphSenderHandle {
  readonly url: string;
  private readonly session = [...crypto.getRandomValues(new Uint8Array(16))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  private readonly receiverOrigin: string;
  private readonly graphText: string;
  private readonly analysisId: string;
  private port?: MessagePort;
  private pendingTransfer?: MessagePort;
  private closed = false;
  private accepted = false;
  private heartbeat?: ReturnType<typeof setInterval>;
  private readonly handshake: ReturnType<typeof setTimeout>;
  private lastHeartbeat = 0;

  constructor(
    private readonly options: QueryGraphSenderOptions,
    private readonly status: (status: QueryGraphSenderStatus) => void,
    private readonly win: Window = window,
    private readonly channel: () => MessageChannel = () => new MessageChannel(),
  ) {
    this.graphText = queryGraphText(options.graph);
    this.analysisId = options.graph.analysisId;
    if (
      !['en', 'ru'].includes(options.locale) ||
      !['light', 'dark'].includes(options.theme)
    )
      throw new Error('Invalid graph presentation.');
    this.receiverOrigin = queryGraphReceiverOrigin(win.location.origin);
    const url = new URL(`/query-graph/${options.mode}`, this.receiverOrigin);
    url.hash = new URLSearchParams({
      session: this.session,
      origin: win.location.origin,
      locale: options.locale,
      theme: options.theme,
    }).toString();
    this.url = url.href;
    this.handshake = setTimeout(
      () => this.finish('failed'),
      QUERY_GRAPH_HANDSHAKE_MS,
    );
    win.addEventListener('message', this.ready);
    win.addEventListener('pagehide', this.pageHide);
    status('connecting');
  }

  private readonly ready = (event: MessageEvent): void => {
    if (
      this.closed ||
      this.port ||
      event.origin !== this.receiverOrigin ||
      event.source !== this.options.peer() ||
      !event.source ||
      event.ports.length
    )
      return;
    if (this.options.isCurrent?.() === false) {
      this.finish('closed');
      return;
    }
    try {
      const message = validateQueryGraphMessage(event.data);
      if (
        message.type !== 'codegrapher-query-ready' ||
        message.session !== this.session
      )
        return;
      const channel = this.channel();
      this.port = channel.port1;
      this.pendingTransfer = channel.port2;
      this.port.onmessageerror = () => this.finish('failed');
      this.port.onmessage = (event) => {
        if (this.closed) return;
        if (this.options.isCurrent?.() === false) {
          this.finish('closed');
          return;
        }
        try {
          const message = validateQueryGraphMessage(event.data);
          if (
            message.session !== this.session ||
            !('analysisId' in message) ||
            message.analysisId !== this.analysisId
          )
            throw new Error();
          // The receiver uses the same checked revoke when a live popup is
          // replaced by an independent offline file or is disposed.
          if (message.type === 'codegrapher-query-revoke') {
            this.finish('closed', false);
            return;
          }
          if (message.type !== 'codegrapher-query-accepted' || this.accepted)
            throw new Error();
          this.accepted = true;
          clearTimeout(this.handshake);
          this.lastHeartbeat = Date.now();
          this.heartbeat = setInterval(() => {
            if (this.closed) return;
            const peer = this.options.peer();
            if (
              this.options.isCurrent?.() === false ||
              !peer ||
              peer.closed ||
              Date.now() - this.lastHeartbeat >= QUERY_GRAPH_LEASE_MS
            ) {
              this.finish('closed');
              return;
            }
            try {
              this.port?.postMessage({
                type: 'codegrapher-query-heartbeat',
                session: this.session,
                analysisId: this.analysisId,
              });
              this.lastHeartbeat = Date.now();
            } catch {
              this.finish('failed');
            }
          }, QUERY_GRAPH_HEARTBEAT_MS);
          this.status('ready');
        } catch {
          this.finish('failed');
        }
      };
      this.port.start();
      this.options
        .peer()
        ?.postMessage(
          { type: 'codegrapher-query-connect', session: this.session },
          this.receiverOrigin,
          [channel.port2],
        );
      this.pendingTransfer = undefined;
      this.port.postMessage({
        type: 'codegrapher-query-graph',
        session: this.session,
        graphText: this.graphText,
      });
    } catch {
      this.finish('failed');
    }
  };

  private readonly pageHide = (): void => this.revoke();

  private finish(status: QueryGraphSenderStatus, notifyPeer = true): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.handshake);
    clearInterval(this.heartbeat);
    this.win.removeEventListener('message', this.ready);
    this.win.removeEventListener('pagehide', this.pageHide);
    this.pendingTransfer?.close();
    this.pendingTransfer = undefined;
    if (this.port) {
      if (notifyPeer) {
        try {
          this.port.postMessage({
            type: 'codegrapher-query-revoke',
            session: this.session,
            analysisId: this.analysisId,
          });
        } catch {
          /* The receiver lease still expires if delivery is unavailable. */
        }
      }
      this.port.onmessage = this.port.onmessageerror = null;
      this.port.close();
      this.port = undefined;
    }
    this.status(status);
  }

  revoke(): void {
    this.finish('closed');
  }
}
