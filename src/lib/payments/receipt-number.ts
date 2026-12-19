export function generateReceiptNumber(paymentId: string, issuedAt: Date = new Date()): string {
  const dateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(issuedAt);
  const date = Object.fromEntries(dateParts.map((part) => [part.type, part.value]));
  const suffix = paymentId.replace(/[^a-zA-Z0-9]/g, '').slice(-8).toUpperCase().padStart(8, '0');
  return `TF-RC-${date.year}${date.month}${date.day}-${suffix}`;
}
