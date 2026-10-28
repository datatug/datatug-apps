import { Injectable } from '@angular/core';
import {
  WalkthroughActivityChannel,
  type WalkthroughActivity,
  type WalkthroughActivityListener,
  type WalkthroughActivityPublishResult,
  type WalkthroughActivitySubscription,
} from '@datatug/product-profiles/tab-runtime';

/**
 * The one app-root in-memory bus generic product owners publish ordinary
 * activity facts to. It owns nothing else: no walkthrough module or state, no
 * active-pointer/listener check, no history, no storage, no logging, no
 * network and no analytics. Publishing with no listener is harmless.
 *
 * Root-provided only. A component provider would create a second bus, so
 * owners inject this service and never construct a channel themselves.
 */
@Injectable({ providedIn: 'root' })
export class ProductActivityService {
  private readonly channel = new WalkthroughActivityChannel();

  /**
   * Publishes synchronously to the listeners that exist at this moment. The
   * channel snapshots the payload before any listener runs, so a listener that
   * navigates cannot change what the remaining listeners receive.
   */
  publish(activity: WalkthroughActivity): WalkthroughActivityPublishResult {
    return this.channel.publish(activity);
  }

  subscribe(
    listener: WalkthroughActivityListener,
  ): WalkthroughActivitySubscription {
    return this.channel.subscribe(listener);
  }
}
