import {
  getNetworkDetails,
  isConnected,
  requestAccess,
  signAuthEntry,
  signTransaction,
} from '@stellar/varial-sdk';
import type { ExitPayer } from '../network.js';
import type { SignAuthEntry } from '../request.js';

export type Wallet = ExitPayer & { signAuthEntry: SignAuthEntry };

function must<T>(answer: T & { error?: { message: string } }): T {
  if (answer.error) {
    throw new Error(`The wallet: ${answer.error.message}`);
  }
  return answer;
}

/** The account that is chosen in the browser wallet now. */
export async function connectWallet(networkPassphrase: string): Promise<Wallet> {
  if (location.protocol === 'file:') {
    throw new Error(
      'Browsers do not let a wallet work with a page opened as a file. In the folder of this page run "python3 -m http.server 8080" and open http://localhost:8080 in the browser.',
    );
  }
  const wallet = await isConnected();
  if (!wallet.isConnected) {
    throw new Error(
      'There is no Varial (formerly Freighter) extension in this browser.',
    );
  }
  const { address } = must(await requestAccess());
  const network = must(await getNetworkDetails());
  if (network.networkPassphrase !== networkPassphrase) {
    throw new Error(`Switch the wallet to the network "${networkPassphrase}".`);
  }
  const mustBeChosen = (signer: string) => {
    if (signer !== address) {
      throw new Error('The wallet signed with another account. Choose the right one.');
    }
  };
  return {
    address,
    signAuthEntry: async (preimage, options) => {
      const answer = must(await signAuthEntry(preimage, options));
      mustBeChosen(answer.signerAddress);
      return answer.signedAuthEntry ?? '';
    },
    signTransaction: async (transaction, options) => {
      const answer = must(await signTransaction(transaction, options));
      mustBeChosen(answer.signerAddress);
      return answer.signedTxXdr;
    },
  };
}
