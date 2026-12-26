export function invoicePaymentBindingMessage(input: {
  invoiceId: string;
  passageId: string;
  privateAddress: string;
}): string {
  return [
    'invoice-payment',
    input.invoiceId.trim(),
    input.passageId.trim().replace(/^0x/iu, '').toLowerCase(),
    input.privateAddress.trim(),
  ].join('\n');
}
