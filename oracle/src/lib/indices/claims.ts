// The ETA 539 national total covers these fifty states, DC, Puerto Rico and the
// Virgin Islands. A count of distinct strings alone cannot establish coverage.
const jurisdictions = new Set(
  "AK AL AR AZ CA CO CT DC DE FL GA HI IA ID IL IN KS KY LA MA MD ME MI MN MO MS MT NC ND NE NH NJ NM NV NY OH OK OR PA PR RI SC SD TN TX UT VA VI VT WA WI WV WY".split(" "),
);

export function fullClaimsWeek(rows: ReadonlyMap<string, number>): boolean {
  if (rows.size !== jurisdictions.size) return false;
  for (const [state, claims] of rows) {
    if (!jurisdictions.has(state) || !Number.isSafeInteger(claims) || claims < 0) return false;
  }
  return true;
}

export function claimsSaturday(day: string): boolean {
  const date = new Date(day + "T00:00:00Z");
  return date.getUTCDay() === 6 && date.toISOString().slice(0, 10) === day;
}
