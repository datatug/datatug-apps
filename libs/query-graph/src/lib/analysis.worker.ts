import { analyzeQueryGraph } from './analyze';

interface AnalysisWorkerScope {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(value: unknown): void;
}
const scope = globalThis as unknown as AnalysisWorkerScope;
let used = false;
scope.onmessage = (event) => {
  if (used) return;
  used = true;
  const request = event.data as {
    analysisId?: unknown;
    input?: unknown;
  } | null;
  if (
    !request ||
    typeof request.analysisId !== 'string' ||
    !/^[a-f0-9]{32}$/.test(request.analysisId)
  )
    return;
  const analysisId = request.analysisId;
  void analyzeQueryGraph(request.input, analysisId).then((result) =>
    scope.postMessage({ analysisId, result }),
  );
};
