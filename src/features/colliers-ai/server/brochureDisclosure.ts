const confidentialBrochure = /保密|[机機]密|内部资料|内部(?:费率|条款|价格|计费)|仅(?:供|限)内部|(?:严禁|禁止|不得)外传|(?:严禁|禁止|不得|不)(?:对外|对客)(?:披露|公开|提供|转发|传播|分发)|\b(?:confidential(?:ity)?|secrets?|internal[\s-]+only|internal (?:rates?|fees?|charges?|terms?)|not\s+for\s+external\s+(?:use|distribution)|do\s+not\s+(?:disclose|distribute|share))\b/iu;

export function hasBrochureConfidentialityMarker(text?: string | null) {
  if (!text) return false;
  const normalized = text.normalize('NFKC')
    .replace(/[\p{Cf}*~\x60]/gu, '').replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '');
  // An underscore can separate words in a filename or mark emphasis in a passage.
  return confidentialBrochure.test(normalized.replace(/_/g, ' '))
    || confidentialBrochure.test(normalized.replace(/_/g, '').replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, ''));
}
