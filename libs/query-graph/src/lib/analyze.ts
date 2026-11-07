import { QueryGraphProjection } from './projection';
import {
  QueryGraphInputError,
  validateQueryGraphInput,
  type QueryGraphAnalysis,
} from './types';

/** Called inside the dedicated worker. Returns only safe codes and wire data. */
export async function analyzeQueryGraph(
  value: unknown,
  analysisId: string,
): Promise<QueryGraphAnalysis> {
  try {
    const input = validateQueryGraphInput(value);
    if (!/^[a-f0-9]{32}$/.test(analysisId))
      throw new QueryGraphInputError('invalid-input');
    if (
      input.language === 'sql' &&
      input.dialect !== 'sqlite' &&
      input.dialect !== 'postgresql'
    )
      throw new QueryGraphInputError('unsupported-dialect');
    if (input.language === 'sql' && input.representation !== undefined)
      throw new QueryGraphInputError('invalid-input');
    if (input.language === 'tugql' && input.dialect !== undefined)
      throw new QueryGraphInputError('invalid-input');
    const projection = new QueryGraphProjection(input, analysisId);
    if (input.language === 'sql') {
      const { projectSql, loadGraphSqlParser } = await import('./sql');
      projectSql(
        projection,
        await loadGraphSqlParser(input.dialect as 'sqlite' | 'postgresql'),
      );
    } else {
      const { projectTugql } = await import('./tugql');
      projectTugql(projection);
    }
    return { status: 'ready', graph: projection.finish() };
  } catch (error) {
    return {
      status: 'error',
      code:
        error instanceof QueryGraphInputError ? error.code : 'analysis-failed',
    };
  }
}
