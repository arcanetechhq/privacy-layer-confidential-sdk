/** What the device does while it sends a request, in this order. When another operation of the account comes first, it starts again. */
export type SendStage =
  'checking' | 'preparing' | 'proving' | 'rechecking' | 'submitting' | 'verifying';

export type SendOptions = { onStage?: (stage: SendStage) => void };

/** For showing only: a mistake in what listens cannot stop the sending. */
export function tellStage({ onStage }: SendOptions, stage: SendStage): void {
  try {
    onStage?.(stage);
  } catch {
    // The sending goes on.
  }
}
