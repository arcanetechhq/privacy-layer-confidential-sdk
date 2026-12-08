import { rpc, scValToNative, xdr } from '@stellar/stellar-sdk';

const FOOTPRINT_REPORT_LIMIT = 8;

function jsonText(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === 'bigint' ? item.toString() : item,
  );
}

export function rejectionDetail(sent: rpc.Api.SendTransactionResponse): string {
  const result = sent.errorResult?.toXdr('base64') ?? sent.status;
  try {
    const events = rpc.inspectDiagnosticEvents(sent).map((event) => {
      const topics = event.topics.map(String).join('/');
      const data = typeof event.data === 'string' ? event.data : jsonText(event.data);
      return `${topics}: ${data}`;
    });
    return [result, ...events].join(' | ');
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown diagnostic';
    return `${result} | diagnostic events unreadable: ${message}`;
  }
}

function ledgerKeyLabel(key: xdr.LedgerKey): string {
  if (key.type !== 'contractData') {
    return key.type;
  }
  return jsonText(scValToNative(key.contractData.key));
}

export async function footprintReport(
  server: rpc.Server,
  data: xdr.SorobanTransactionData,
): Promise<string> {
  const readWrite = data.resources.footprint.readWrite;
  const readOnly = data.resources.footprint.readOnly.length;
  if (readWrite.length === 0) {
    return `rw=0 ro=${String(readOnly)}`;
  }
  const fetched = await server.getLedgerEntries(...readWrite);
  const ranked: { bytes: number; label: string }[] = [];
  let stored = 0;
  for (const entry of fetched.entries) {
    const sized = { bytes: entry.val.toXdr().length, label: ledgerKeyLabel(entry.key) };
    stored += sized.bytes;
    const index = ranked.findIndex((item) => sized.bytes > item.bytes);
    ranked.splice(index === -1 ? ranked.length : index, 0, sized);
  }
  const listed = ranked
    .slice(0, FOOTPRINT_REPORT_LIMIT)
    .map((entry) => `${entry.label}=${String(entry.bytes)}`)
    .join(', ');
  return `rw=${String(readWrite.length)} ro=${String(readOnly)} stored=${String(stored)} ${listed}`;
}
