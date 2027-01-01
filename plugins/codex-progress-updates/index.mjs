export const name = 'codex-progress-updates';
export const inject = ['systemPrompt'];

export const PROGRESS_UPDATES_SECTION = 'behavior:progress-updates';

export const PROGRESS_UPDATES_PROMPT = [
  'Progress updates:',
  '- Before starting work that requires tool calls, send a brief 1–2 sentence user-facing update stating what you are about to do, then immediately call the tools.',
  '- During longer multi-step work, send a short update roughly every 60 seconds or at natural milestones (after discovering key findings, completing a distinct step, or changing approach): briefly state what you just found or completed and what you will do next.',
  '- Keep working immediately after each progress update—never pause or wait for user confirmation after sending an update unless you genuinely need a decision or are blocked.',
  "- Write updates in the user's language, keep them concise and concrete, and do not expose internal reasoning or irrelevant tool logs.",
  '- Skip progress updates for simple, quick tasks, and do not repeat filler updates while waiting on an external command or status with no new changes.',
].join('\n');

export function apply(ctx) {
  ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
    const result = await next();
    const targetIndex = result.sections.findIndex(
      (section) => section.name === PROGRESS_UPDATES_SECTION && section.retire !== true,
    );
    if (targetIndex < 0) return result;
    const sections = result.sections.slice();
    sections[targetIndex] = {
      ...sections[targetIndex],
      text: PROGRESS_UPDATES_PROMPT,
      interpolate: false,
    };
    return {
      ...result,
      sections,
    };
  });
}
