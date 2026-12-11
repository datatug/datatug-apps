import type { CheckoutConfig, CheckoutSelection } from './checkout-contracts';
export const PRO_PLANS: Readonly<Record<'monthly' | 'yearly', string>>;
export const BUSINESS_PLANS: Readonly<Record<'monthly' | 'yearly', string>>;
export function checkoutSelection(search: string): CheckoutSelection | null;
export function selection(search: string): CheckoutSelection | null;
export function returnSelection(
  search: string,
): { mode: 'test' | 'live'; sessionId: string } | null;
export function checkoutChoice(
  search: string,
  returning?: boolean,
): { test: boolean } | null;
export function pricingReturnUrl(period: string | null, mode: string): string;
export const TEST_CHECKOUT_ORIGIN: string;
export const TEST_PREVIEW_PROJECT_ORIGIN: string;
export function checkoutRail(
  search: string,
  returning: boolean,
  normalApiBaseUrl: string,
  forceTest: boolean,
): {
  chosen: CheckoutSelection | { mode: 'test' | 'live'; sessionId: string };
  mode: 'test' | 'live';
  apiOrigin: string;
} | null;
export function modeForSessionID(
  value: unknown,
): CheckoutConfig['mode'] | undefined;
export function checkoutConfig(
  mode: CheckoutConfig['mode'],
  normalApiBaseUrl: string,
  forceTest: boolean,
): CheckoutConfig | null;
