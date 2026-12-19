export function packagePriceBreakdown(pricePerSession: number, sessionsTotal: number) {
  const list = Math.max(0, Math.round(Number(pricePerSession) || 0)) * Math.max(1, Math.round(sessionsTotal));
  return { list };
}
