import { stripPitchOfficeBudgets } from './brief-material';
import { pitchModelInstruction } from './copy-guard';
import { cleanPitchText } from './intake';
import { readMarkdown } from './markdown-structure';

function explicitPersonLabels(text: string) {
  return text.replace(/\p{Cf}/gu, '').replace(/(^|[\n|;；,，。\t])([ \t#>*_~`-]*)(?:成员)?姓名(?=[ \t*_~`]*[:：=|,，\t\n]|$)/g, '$1$2员工姓名');
}

export function cleanPitchModelContacts(input: string, relatedText = '') {
  return cleanPitchText(explicitPersonLabels(input), explicitPersonLabels(relatedText));
}

export function publicPitchModelText(input: string, office = false, relatedText = '') {
  const clean = cleanPitchModelContacts(input, relatedText).text;
  const { lines, metadataTitle } = readMarkdown(clean);
  const visible = [...(metadataTitle ? [`# ${metadataTitle}`] : []), ...lines];
  return stripPitchOfficeBudgets(visible.map(line => line.split(/(?<=[。；;！？!?])/u)
    .filter(part => !pitchModelInstruction.test(part)).join('')).join('\n'), office).text;
}
