import {
  deliverySentences, hasRestrictedClientCopy, isStandaloneRestrictedAmount, priceAmounts, stripRestrictedSentences,
} from '@/src/lib/shared-intelligence/delivery/desensitization';
import { hasBrochureConfidentialityMarker } from './brochureDisclosure';

const amount = /(?:\d{1,9}|\d{1,3}(?:,\d{3})+)(?:\.\d{1,4})?/.source;
const cadence = /(?:\s*[/／]\s*(?:平方米|平米|平|m2|月|年|天|日)){0,2}/i.source;
const value = amount + '\\s*元' + cadence;
const quoteField = new RegExp('^(?:公开|对外|挂牌|公示)?\\s*(?:挂牌报价|挂牌租金|公开报价|公开租金|对外报价|对外租金|表面租金|面价)\\s*[:：]?\\s*(' + value + ')$', 'iu');
const quoteValue = new RegExp('^' + value + '$', 'iu');

export function isPublicBrochureQuoteValue(text: string) {
  return quoteValue.test(text.normalize('NFKC'));
}

/** Project only the explicitly public asking price, never the passage or its qualifiers. */
export function publicBrochureQuotes(excerpt: string, section = '', title = '') {
  if ([title, section, excerpt].some(hasBrochureConfidentialityMarker)) return [];
  if ([title, section].some(hasRestrictedClientCopy)) return [];
  // A marked private block can put a bare quote on a later line.
  if (/(?:^|[\r\n])\s*[*#> -]*(?:内部备注|仅供内部|保密条款|internal notes?)\s*[:：]?\s*(?:[\r\n]|$)/im.test(excerpt)) return [];
  const restrictedAmounts = new Set<number>();
  let restrictedBefore = false;
  for (const sentence of deliverySentences(excerpt)) {
    if (!sentence.trim()) continue;
    const restricted = hasRestrictedClientCopy(sentence);
    const continuation = restrictedBefore && isStandaloneRestrictedAmount(sentence);
    restrictedBefore = restricted;
    if (!restricted && !continuation) continue;
    const amounts = priceAmounts(sentence);
    // A mixed sentence can retain one verified public quote before the private clause.
    if (restricted && stripRestrictedSentences(sentence)) amounts.shift();
    for (const number of amounts) restrictedAmounts.add(number);
  }
  return deliverySentences(stripRestrictedSentences(excerpt)).flatMap(sentence => {
    const text = sentence.normalize('NFKC').replace(/[。；;！？!?．.]+\s*$/, '').trim();
    const quote = quoteField.exec(text)?.[1];
    if (!quote || restrictedAmounts.has(priceAmounts(quote)[0])) return [];
    return [quote.replace(/\s*\/\s*/g, '/').replace(/m2/gi, '㎡').replace(/\s*元/, ' 元')];
  });
}
