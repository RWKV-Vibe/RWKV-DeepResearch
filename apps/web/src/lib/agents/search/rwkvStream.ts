export type ResearchStep = {
  stage:
    | 'start'
    | 'plan'
    | 'questions'
    | 'search'
    | 'read'
    | 'scope'
    | 'rank'
    | 'select'
    | 'conditions'
    | 'evidence'
    | 'expand'
    | 'terms'
    | 'revise'
    | 'gaps'
    | 'review'
    | 'analyze'
    | 'synthesis'
    | 'write'
    | 'finish';
  title: string;
  detail?: string;
  delta?: string;
  url?: string;
  state?: 'running' | 'failed' | 'done';
  id?: string;
  durationMs?: number;
};
export type Progress = (event: ResearchStep) => void;

export function researchStream<T>(
  request: AbortSignal,
  work: (signal: AbortSignal, notify: Progress) => Promise<T>,
  failure: (e: unknown) => string,
) {
  const cancel = new AbortController();
  const signal = AbortSignal.any([request, cancel.signal]);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      function send(type: string, data: unknown) {
        if (!signal.aborted)
          controller.enqueue(
            encoder.encode(JSON.stringify({ type, data }) + '\n'),
          );
      }
      const stop = () => {
        if (!cancel.signal.aborted) controller.close();
      };
      if (request.aborted) {
        stop();
        return;
      }
      request.addEventListener('abort', stop, { once: true });
      void work(signal, (event) => send('progress', event))
        .then((result) => send('result', result))
        .catch((e) => send('error', failure(e)))
        .finally(() => {
          request.removeEventListener('abort', stop);
          if (!signal.aborted) controller.close();
        });
    },
    cancel() {
      cancel.abort();
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}

export async function readResearch<T>(
  response: Response,
  notify: Progress,
): Promise<T> {
  if (!response.body) throw new Error('未收到搜索进度。');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let result: T | undefined;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done && result !== undefined) return result;
      if (done) throw new Error('搜索连接中断，已保留收到的步骤。');
      const lines = (buffer + value).split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        const { type, data } = JSON.parse(line);
        if (type === 'progress') notify(data);
        if (type === 'error') throw new Error(data);
        if (type === 'result') result = data;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
