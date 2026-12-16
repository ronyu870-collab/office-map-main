import type { Cell } from './types';
import { formats } from './styles';

// Keep generated formulas inside the classic Excel / WPS function set.
// Quoted strings and sheet names are literals, never function calls.
const functions = new Set([
  'ABS', 'AND', 'AVERAGE', 'COUNT', 'COUNTA', 'COUNTIF', 'COUNTIFS', 'IF', 'IFERROR',
  'INDEX', 'ISBLANK', 'ISERROR', 'ISNUMBER', 'MATCH', 'MAX', 'MIN', 'MOD', 'NOT',
  'OR', 'ROUND', 'ROUNDDOWN', 'ROUNDUP', 'SUM', 'SUMIF', 'SUMIFS', 'SUMPRODUCT',
  'TEXT', 'VLOOKUP',
]);

export function assertWpsCompatibleFormula(formula: string) {
  const expression = formula.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'/g, ' ');
  if (!formula.trim() || /_xl(?:fn|ws)\.|#(?:DIV\/0!|VALUE!|N\/A|REF!)/i.test(expression)) {
    throw new Error('Invalid Excel/WPS formula');
  }
  for (const match of expression.matchAll(/([a-z_][\w.]*)\s*\(/gi)) {
    if (!functions.has(match[1].toUpperCase())) throw new Error('Unsupported Excel/WPS function: ' + match[1]);
  }
}

const guard = (test: string, expression: string) => `IFERROR(IF(${test},${expression},""),"")`;

export function safeDivideFormula(numerator: string, denominator: string) {
  return guard(`AND(ISNUMBER(${numerator}),ISNUMBER(${denominator}),(${denominator})<>0)`,
    `(${numerator})/(${denominator})`);
}

export function safePercentChangeFormula(current: string, previous: string) {
  return guard(`AND(ISNUMBER(${current}),ISNUMBER(${previous}),(${previous})<>0)`,
    `((${current})-(${previous}))/(${previous})`);
}

export function safeDifferenceFormula(current: string, previous: string, scale = 1) {
  return guard(`AND(ISNUMBER(${current}),ISNUMBER(${previous}))`, `((${current})-(${previous}))*${scale}`);
}

export function safeWeightedAverageFormula(values: string, weights: string) {
  // Missing observations must not contribute their weights to the denominator.
  const total = `SUMPRODUCT(--ISNUMBER(${values}),${weights})`;
  return safeDivideFormula(`SUMPRODUCT(${values},${weights})`, total);
}

export function safeSumFormula(...ranges: string[]) {
  const refs = ranges.join(',');
  return guard(`COUNT(${refs})>0`, `SUM(${refs})`);
}

export function writeNumericCell(cell: Cell, value: number | null | undefined, numFmt: string = formats.decimal) {
  cell.value = typeof value === 'number' && Number.isFinite(value) ? value : null;
  cell.numFmt = numFmt;
}

export function writeFormulaCell(cell: Cell, formula: string, cachedResult: number | string | null | undefined, numFmt?: string) {
  const expression = formula.trim().replace(/^=/, '');
  assertWpsCompatibleFormula(expression);
  // ExcelJS omits <v> for null. An empty string produces t="str" with an empty <v/>.
  const result = cachedResult == null || (typeof cachedResult === 'number' && !Number.isFinite(cachedResult)) ? '' : cachedResult;
  cell.value = { formula: expression, result };
  if (numFmt) cell.numFmt = numFmt;
}
