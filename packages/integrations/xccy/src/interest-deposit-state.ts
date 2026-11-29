import type {
  StateBridge,
  StateBridgeDefinition,
} from '@arcanetech/privacy-sdk-core/state';
import { z } from 'zod';

const INTEREST_DEPOSITS = '$.xccy.interestDeposits';

const interestDepositSchema = z
  .object({
    chainIndex: z.number().int().nonnegative(),
    account: z.string().min(1),
    marketId: z.string().min(1),
    token: z.string().min(1),
    principal: z.string().min(1),
    lockedRate: z.string().min(1),
    exitTime: z.string().min(1),
  })
  .strict();

export type InterestDeposit = z.infer<typeof interestDepositSchema>;

const saveInterestDepositSchema = z
  .object({
    type: z.literal('xccy.saveInterestDeposit'),
    record: interestDepositSchema,
  })
  .transform(({ type, record }) => ({
    type,
    operations: [
      {
        opType: 'recordSet' as const,
        jsonPath: INTEREST_DEPOSITS,
        key: interestDepositKey(record),
        value: record,
      },
    ],
  }));

const listInterestDepositsSchema = z
  .object({
    type: z.literal('xccy.listInterestDeposits'),
  })
  .transform(({ type }) => ({
    type,
    operations: [
      {
        opType: 'recordValues' as const,
        jsonPath: INTEREST_DEPOSITS,
      },
    ],
  }));

export const xccyInterestDepositDefinitions: StateBridgeDefinition[] = [
  {
    type: 'xccy.saveInterestDeposit',
    mode: 'write',
    schema: saveInterestDepositSchema,
  },
  {
    type: 'xccy.listInterestDeposits',
    mode: 'read',
    schema: listInterestDepositsSchema,
  },
];

export async function saveInterestDeposit(
  bridge: StateBridge,
  record: InterestDeposit,
): Promise<void> {
  await bridge.write({ type: 'xccy.saveInterestDeposit', record });
}

export async function listInterestDeposits(
  bridge: StateBridge,
): Promise<InterestDeposit[]> {
  return bridge.read<InterestDeposit[]>({ type: 'xccy.listInterestDeposits' });
}

function interestDepositKey(record: InterestDeposit): string {
  return `${record.marketId}:${record.token}:${String(record.chainIndex)}:${record.account}`;
}
