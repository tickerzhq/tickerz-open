/**
 * What Alchemy's plan allows, in one place. The account is on the free plan; pay as you go lifts the two limits that bind
 * (docs read Dec 26 2026: alchemy.com/docs/reference/pricing-plans, /prices-api-faq, /throughput):
 *
 *                        free            pay as you go
 *   Prices API requests  300 an hour     10,000 an hour
 *   throughput           300 CU a second 10,000 CU a second
 *   compute units        30M a month     $0.525 per million, every one billed
 *
 * ALCHEMY_PLAN=payg in Vercel turns the second column on. Any other value, or none, is the free plan, so a typo can
 * never spend. Set it only once the account is on pay as you go with credits on it: on the free plan the larger runs
 * would hit the 300 an hour limit and leave volumes unread. docs/alchemy.md has the steps.
 */
export type AlchemyPlanName = "free" | "payg";
export type AlchemyPlan = {
  name: AlchemyPlanName;
  /** The Prices API's request limit. */
  pricesRequestsPerHour: number;
  /** Prices API calls one /api/cron/alchemy run may make. Four runs an hour. */
  runRequests: number;
  /** A volume older than this may be read again. Under 15 minutes means every run reads every asset. */
  volumeRefreshMs: number;
  /** Compute units a second our chain reads may use, under the account's throughput so the price reads keep room. */
  cuPerSec: number;
  /** The wait between pages when the oracle reads a day of $MINTS here, and the step its waits grow by after a refusal. */
  solanaPageMs: number;
  solanaRetryMs: number;
};

export const ALCHEMY_PLANS: Readonly<Record<AlchemyPlanName, AlchemyPlan>> = {
  free: { name: "free", pricesRequestsPerHour: 300, runRequests: 50, volumeRefreshMs: 45 * 60e3, cuPerSec: 200, solanaPageMs: 1_000, solanaRetryMs: 5_000 },
  payg: { name: "payg", pricesRequestsPerHour: 10_000, runRequests: 350, volumeRefreshMs: 10 * 60e3, cuPerSec: 2_000, solanaPageMs: 120, solanaRetryMs: 2_000 },
};

export function alchemyPlan(env: Record<string, string | undefined> = process.env): AlchemyPlan {
  return env.ALCHEMY_PLAN?.trim().toLowerCase() === "payg" ? ALCHEMY_PLANS.payg : ALCHEMY_PLANS.free;
}

/** Compute units one Prices API call costs (compute-unit-costs). */
export const PRICES_CALL_CU = 40;
/** Pay as you go, dollars per million compute units. */
export const PAYG_USD_PER_MILLION_CU = 0.525;

/** The most compute units /api/cron/alchemy can use in a 31 day month: every run spending its whole budget. */
export const maxMonthlyPriceCu = (p: AlchemyPlan) => p.runRequests * 4 * 24 * 31 * PRICES_CALL_CU;
/** The most those cost in dollars on pay as you go, before credits. */
export const paygUsd = (cu: number) => (cu / 1e6) * PAYG_USD_PER_MILLION_CU;
