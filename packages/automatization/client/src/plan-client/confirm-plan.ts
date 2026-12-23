import {
  planId,
  readPlan as readPlanDocument,
  type Plan,
} from '@arcanetech/privacy-sdk-automatization-plan';
import { getJson, postJson, ServiceRequestError } from '../transport/index.js';
import { ConfirmValidationError } from './confirm-validation-error.js';
import { PlanNotFoundError } from './plan-not-found-error.js';

const DIFFERENT_PLAN_ID = 'Confirm returned a different Plan ID';
const DIFFERENT_COMMITMENTS = 'Plan ID does not match the initial Deposit';

export async function confirmPlan(
  baseUrl: string,
  plan: Plan,
  sorobanAuthorization: string,
  depositor: string | undefined,
): Promise<{ id: string }> {
  const id = await planId(plan);
  let returnedId: string;
  try {
    returnedId = requiredId(
      await postConfirm(baseUrl, { plan, sorobanAuthorization, depositor }),
    );
  } catch (error) {
    return recoverConfirm(baseUrl, plan, id, error);
  }
  if (returnedId !== id) {
    throw new Error(DIFFERENT_PLAN_ID);
  }
  return { id: returnedId };
}

export async function readSavedPlan(baseUrl: string, id: string): Promise<Plan> {
  try {
    return readPlanDocument(await getJson(baseUrl, `/plans/${encodeURIComponent(id)}`));
  } catch (error) {
    if (error instanceof ServiceRequestError && error.status === 404) {
      throw new PlanNotFoundError();
    }
    throw error;
  }
}

async function postConfirm(
  baseUrl: string,
  request: {
    readonly plan: Plan;
    readonly sorobanAuthorization: string;
    readonly depositor: string | undefined;
  },
): Promise<unknown> {
  const depositor = request.depositor;
  return postJson(baseUrl, '/plans', {
    plan: request.plan,
    sorobanAuthorization: request.sorobanAuthorization,
    ...(depositor === undefined || depositor.length === 0 ? {} : { depositor }),
  });
}

async function recoverConfirm(
  baseUrl: string,
  plan: Plan,
  id: string,
  confirmError: unknown,
): Promise<{ id: string }> {
  const stored = await readAfterConfirm(baseUrl, id, confirmError);
  if (!sameInitialCommitments(stored, plan)) {
    throw new Error(DIFFERENT_COMMITMENTS);
  }
  return { id };
}

async function readAfterConfirm(
  baseUrl: string,
  id: string,
  confirmError: unknown,
): Promise<Plan> {
  try {
    return await readSavedPlan(baseUrl, id);
  } catch (error) {
    if (error instanceof PlanNotFoundError) {
      throw unrecoveredConfirm(confirmError);
    }
    throw error;
  }
}

function unrecoveredConfirm(confirmError: unknown): unknown {
  if (confirmError instanceof ServiceRequestError && confirmError.status === 400) {
    return new ConfirmValidationError(confirmError.message);
  }
  return confirmError;
}

function sameInitialCommitments(stored: Plan, plan: Plan): boolean {
  return commitmentKey(stored) === commitmentKey(plan);
}

function commitmentKey(plan: Plan): string {
  const row = plan.rows[0];
  if (row?.kind !== 'deposit') {
    return '';
  }
  return row.step.pinnedOutputs.map((note) => note.commitment).join('\n');
}

function requiredId(body: unknown): string {
  if (
    body === null ||
    typeof body !== 'object' ||
    !('id' in body) ||
    typeof body.id !== 'string'
  ) {
    throw new Error('Missing plan id');
  }
  return body.id;
}
