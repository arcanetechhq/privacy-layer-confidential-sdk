import { getPrivacyPoolService } from '../transact/pool/singleton.js';
import {
  signPrivateAddressMessageWithSdk,
  verifyPrivateAddressMessageWithSdk,
} from '../transact/index.js';

export async function signPrivateAddressMessageWithEnvironment(input: {
  spendScalarHex: string;
  message: string;
}): Promise<string> {
  const sdk = await getPrivacyPoolService().getInitializedSdk();
  return signPrivateAddressMessageWithSdk({
    sdk,
    spendScalarHex: input.spendScalarHex,
    message: input.message,
  });
}

export async function verifyPrivateAddressMessageWithEnvironment(input: {
  privateAddress: string;
  message: string;
  signature: string;
}): Promise<boolean> {
  const sdk = await getPrivacyPoolService().getInitializedSdk();
  return verifyPrivateAddressMessageWithSdk({
    sdk,
    privateAddress: input.privateAddress,
    message: input.message,
    signature: input.signature,
  });
}
