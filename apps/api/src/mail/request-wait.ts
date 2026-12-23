import type { AppContext } from '../context.js';

/** How long a request waits for its emails before answering (nginx gives up after 60 s). */
export const EMAIL_WAIT_MS = 10_000;

/**
 * Waits for the emails of a request, but not longer than `ctx.emailWaitMs`: with a working SMTP
 * server the answer already tells who was notified, with a slow one the request still succeeds and
 * the emails go on in the background. Never throws: a failure is logged. Emails still waiting when
 * the process stops are lost, and their recipients stay without `notified_at` (they can be resent).
 */
export async function waitForEmails(
  ctx: Pick<AppContext, 'emailWaitMs' | 'logger'>,
  sending: Promise<unknown>,
): Promise<void> {
  const settled = sending.catch((error: unknown) => {
    const { name, code } = error as { name?: string; code?: string };
    ctx.logger.error({ err: { name, code } }, 'sending the emails of a request failed');
  });
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ctx.emailWaitMs);
  });
  await Promise.race([settled, limit]);
  clearTimeout(timer);
}
