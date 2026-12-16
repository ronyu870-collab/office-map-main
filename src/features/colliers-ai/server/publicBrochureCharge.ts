import { deliverySentences, hasRestrictedClientCopy } from '@/src/lib/shared-intelligence/delivery/desensitization';
import { hasBrochureConfidentialityMarker } from './brochureDisclosure';

export type BrochureChargeTopic = 'management' | 'hvac';
export const hvacExclusion = /(?:未|不)(?:含|包含|包括)/.source;

const amount = /(?:\d{1,3}(?:,\d{3})+|\d{1,9})(?:\.\d{1,4})?/.source;
const divider = /\s*\/\s*/.source;
const terminal = /[。.!！;；]+$/.source;
const hvac = '(?:(?:中央)?空调(?:费)?|冷气(?:费)?)';
const timing = '(?:工作日标准时段|标准时段|工作日|标准|正常时段|基础)';
const excluded = '(?:另计|另收|另行计费|单独计费|单独收费|需另行约定)';
const hvacScope = '(?:(?:含|包含|包括|' + hvacExclusion + ')' + timing + '?' + hvac
  + '|' + timing + '?' + hvac + '(?:' + excluded + '|' + hvacExclusion + '|除外)'
  + '|仅(?:供|限)(?:工作日标准时段|工作日|标准时段|正常时段)' + hvac + '?)';
const management = new RegExp('^((?:物业管理|物业服务|管理服务|物业|管理)费)\\s*[:：]?\\s*(' + amount + ')\\s*元' + divider
  + '(?:平方米|平米|m2)' + divider + '月(\\s*[,，;；、]\\s*' + hvacScope + ')*$', 'iu');
const overtime = new RegExp('^(周末|周六|周日|节假日|工作日)(?:加时|加班|加开)空调(?:费)?\\s*[:：]?\\s*('
  + amount + ')\\s*元' + divider + '(?:(小时)'+ divider + '(区|区域|层|整层)|(区|区域|层|整层)' + divider
  + '小时)\\s*[,，;；、]\\s*(?:最低\\s*)?(' + amount + ')\\s*小时(?:起计|起订|起算)$', 'iu');
const englishManagement = new RegExp('^(?:property management fees?|management fees?|service charges?)\\s*[:=]?\\s*(?:CNY|RMB)\\s*'
  + amount + '\\s*(?:[/ ]+\\s*(?:per\\s+)?)(?:m2|sq\\.?\\s*m\\.?|sqm)\\s*(?:[/ ]+\\s*(?:per\\s+)?)(?:mo|month)'
  + '(?:\\s*[,;]\\s*(?:(?:(?:standard|business.hours|weekday)\\s+)*(?:HVAC|air conditioning)\\s+'
  + '(?:is\\s+)?(?:included|excluded|not included|charged separately|subject to separate agreement)'
  + '|(?:includes?|excludes?)\\s+(?:(?:standard|business.hours|weekday)\\s+)*(?:HVAC|air conditioning)'
  + '|(?:standard weekday hours|business hours|weekdays) only|limited to (?:standard weekday hours|business hours|weekdays)))*$', 'iu');
const englishOvertime = new RegExp('^(?:weekday|weekend|holiday)\\s+(?:after.hours|overtime)\\s+(?:HVAC|air conditioning)(?:\\s+(?:charge|fee))?\\s*[:=]?\\s*'
  + '(?:CNY|RMB)\\s*' + amount + '\\s*[/ ]+\\s*(?:per\\s+)?(?:hour|hr|h)\\s*[/ ]+\\s*(?:per\\s+)?(?:zone|floor)'
  + '\\s*[,;]\\s*(?:minimum\\s*(?:of\\s*)?' + amount + '\\s*hours?|' + amount + '[- ]hours?\\s*minimum)$', 'iu');

export function mayProjectBrochureCharge(text: string) {
  return !hasBrochureConfidentialityMarker(text) && !hasRestrictedClientCopy(text);
}

const chargeContinuation = new RegExp(String.raw`[;；]\s*(?=(?:含|包含|包括|${hvacExclusion}|仅(?:供|限))|(?:(?:工作日标准时段|标准时段|工作日|标准|正常时段|基础)?(?:中央)?(?:空调|冷气))|(?:最低\s*)?\d[\d,.]*\s*小时|(?:(?:standard|business.hours|weekday)\s+)*(?:HVAC|air conditioning)|(?:includes?|excludes?|minimum|limited to)\s+|(?:standard weekday hours|business hours|weekdays) only)`, 'giu');
const excludedHvac = new RegExp(hvacExclusion + '|除外', 'u');

function chargeSentences(value: string) {
  // Some brochures put inclusion or minimum billing in the next clause, separated by a semicolon.
  const normalized = value.normalize('NFKC').trim().replace(chargeContinuation, ', ');
  return deliverySentences(normalized).map(part => part.trim().replace(new RegExp(terminal, 'u'), '').trim()).filter(Boolean);
}

export function isPublicBrochureChargeValue(topic: BrochureChargeTopic, value: string) {
  if (!mayProjectBrochureCharge(value)) return false;
  const parts = chargeSentences(value);
  const patterns = topic === 'management' ? [management, englishManagement] : [overtime, englishOvertime];
  return parts.length > 0 && parts.every(part => patterns.some(pattern => pattern.test(part)));
}

export function localizeBrochureCharge(topic: BrochureChargeTopic, value: string) {
  if (!isPublicBrochureChargeValue(topic, value)) return undefined;
  return chargeSentences(value).map(line => {
    const property = topic === 'management' && management.exec(line);
    if (property) {
      const inclusions = line.split(/[，,；;、](?!\d{3}\b)/u).slice(1).map(part => {
        const hours = /工作日标准时段/.test(part) ? 'standard weekday hours'
          : /工作日/.test(part) ? 'weekdays' : /标准|正常时段|基础/.test(part) ? 'standard hours' : '';
        if (/仅(?:供|限)/.test(part)) return /空调|冷气/.test(part) ? 'HVAC during ' + hours + ' only' : hours + ' only';
        const period = hours ? 'HVAC during ' + hours : 'HVAC';
        const status = /需另行约定/.test(part) ? 'subject to separate agreement' : /另计|另收|另行计费|单独计费|单独收费/.test(part)
          ? 'charged separately' : excludedHvac.test(part) ? 'excluded' : 'included';
        return period + ' ' + status;
      });
      return 'Service charge CNY ' + property[2] + '/m²/mo' + inclusions.map(item => ', ' + item).join('') + '.';
    }
    const charge = topic === 'hvac' && overtime.exec(line);
    if (charge) {
      const window: Record<string, string> = { 周末: 'Weekend', 周六: 'Saturday', 周日: 'Sunday', 节假日: 'Holiday', 工作日: 'Weekday' };
      return `${window[charge[1]]} after-hours HVAC CNY ${charge[2]}/hr/${/层/.test(charge[4] ?? charge[5]) ? 'floor' : 'zone'}, ${charge[6]}-hour minimum.`;
    }
    return line.replace(/\bm2\b/g, 'm²').replace(/\/month\b/gi, '/mo').replace(/\bRMB\b/gi, 'CNY') + '.';
  }).join(' ');
}
