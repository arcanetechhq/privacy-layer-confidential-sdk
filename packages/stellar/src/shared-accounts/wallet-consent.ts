import { Keypair } from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import type { Book, Runtime } from './book.js';
import { fieldHex } from './core.js';
import { SharedAccountError } from './errors.js';
import { accountAddress } from './members.js';
import type { ChangeMessage, PaymentMessage } from './messages.js';
import { kindOf, payeeOf, summarize } from './requests.js';

export type ConsentAction = 'Approve' | 'Confirm' | 'Cancel' | 'Propose';

const ASSET_CODE = /^[a-zA-Z0-9]{1,12}$/;
const MOST_DECIMALS = 38;

function amountText(runtime: Runtime, asset: string, amount: bigint): string {
  const known = runtime.config.describeAsset?.(asset);
  const exact = `${amount} smallest units`;
  if (
    !known ||
    !ASSET_CODE.test(known.code) ||
    !Number.isInteger(known.decimals) ||
    known.decimals < 0 ||
    known.decimals > MOST_DECIMALS
  ) {
    return exact;
  }
  const digits = [...amount.toString().padStart(known.decimals + 1, '0')];
  const fraction = digits.splice(digits.length - known.decimals);
  const kept = fraction.slice(0, fraction.findLastIndex((digit) => digit !== '0') + 1);
  const point = kept.length > 0 ? ['.'] : [];
  // The name and the decimals come from outside, the number behind them is what is signed.
  return `${[...digits, ...point, ...kept].join('')} ${known.code} (${exact})`;
}

/** Computed from what is signed, not from the purpose its author wrote. */
function paymentLines(
  runtime: Runtime,
  action: ConsentAction,
  message: PaymentMessage,
): string[] {
  const { asset, amount, fee } = summarize(message.request);
  if (!asset || kindOf(message.request) === 'merge') {
    return [
      `Action: ${action} joining two parts of the balance`,
      `Asset: ${message.asset ?? 'unknown'}`,
    ];
  }
  const isPublic = message.request.withdrawal.value > 0n;
  return [
    `Action: ${action} ${isPublic ? 'a public withdrawal' : 'a private payment'}`,
    `Amount: ${amountText(runtime, asset, amount)}`,
    `Fee: ${amountText(runtime, asset, fee)}`,
    `Asset: ${asset}`,
    `Recipient: ${payeeOf(message) ?? 'unknown'}`,
  ];
}

const changeLines = (
  action: ConsentAction,
  { members, request }: ChangeMessage,
): string[] => [
  // The author approves with the same signature, and it counts when everybody has confirmed.
  `Action: ${action === 'Propose' ? 'Propose and approve' : action} a new team`,
  `Approvals needed: ${request.newTeam?.threshold ?? 0n} of ${members.length}`,
  ...members.map((member, place) => `Member ${place + 1}: ${member}`),
];

/** What the wallet shows. Names are left out: other people write them. */
export async function consentText(
  runtime: Runtime,
  book: Book,
  action: ConsentAction,
  message: PaymentMessage | ChangeMessage,
): Promise<string> {
  return [
    'Arcane multisig',
    ...(message.kind === 'change'
      ? changeLines(action, message)
      : paymentLines(runtime, action, message)),
    `Account: ${await accountAddress(book.account)}`,
    `Request: ${fieldHex(message.request.id)}`,
    `Applications accept it until: ${new Date(Number(message.expiresAt)).toISOString()}`,
    `Network: ${runtime.config.networkPassphrase}`,
  ].join('\n');
}

async function walletSignature(runtime: Runtime, text: string): Promise<Buffer> {
  try {
    return Buffer.from(await runtime.config.signMessage(text), 'base64');
  } catch {
    throw new SharedAccountError('wallet_declined', 'The wallet did not sign.');
  }
}

function isSignedBy(address: string, text: string, signature: Buffer): boolean {
  try {
    return Keypair.fromPublicKey(address).verifyMessage(text, signature);
  } catch {
    return false;
  }
}

/**
 * Shows the action in the wallet of the member and waits for the answer. Without it nothing is signed or sent.
 * The network checks the key of the member, not this answer: it does not protect from a replaced page.
 */
export async function askWallet(runtime: Runtime, text: string): Promise<void> {
  const signature = await walletSignature(runtime, text);
  if (!isSignedBy(runtime.config.member.address, text, signature)) {
    throw new SharedAccountError(
      'wrong_wallet',
      'The answer came from another wallet than the one of this member.',
    );
  }
}
