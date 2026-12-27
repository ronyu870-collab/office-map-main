export const COMPANY_QUERY_LIMIT = 160;

export type CompanyCandidate = {
  canonicalName: string;
  verified?: boolean;
  taxId?: string;
  candidateToken?: string;
};

export type CompanyRegistrySearch = {
  candidates: CompanyCandidate[];
  lookupEnabled: boolean;
};

const placeholder = /^(未知(企业|公司|客户)?|不详|待定|待确认|保密(企业|公司|客户)?|暂未透露|未披露|未提供|测试(企业|公司|客户)?|某(企业|公司|客户)|个人客户|个人|无|空|暂无|N\/?A|null|none|TBD|未填写|集团|公司|有限公司|有限责任公司)$/i;

export function cleanCompanyName(value: string) {
  return value.normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/gu, '')
    .replace(/^[\t ]*(企业名称|企业全称|公司名称|客户名称|客户全称)[\t ]*:[\t ]*/u, '')
    .replace(/[\t ]*\((疑似|待核实|待确认|原名)\)[\t ]*$/u, '')
    .replace(/[\t ]+/g, ' ')
    .replace(/^ | $/g, '');
}

export function validCompanyName(value: string) {
  return value.length >= 2 && value.length <= COMPANY_QUERY_LIMIT
    && /^[\p{Script=Han}a-zÀ-ÖØ-öø-ÿ0-9 .&·(),'’_-]+$/iu.test(value)
    && /[\p{Script=Han}a-zÀ-ÖØ-öø-ÿ]/iu.test(value)
    && !placeholder.test(value);
}

export function normalizeCompanyName(value: string) {
  return cleanCompanyName(value).toLowerCase().replace(/\s+/gu, '');
}

export function normalizeCompanyTaxId(value: string) {
  return value.normalize('NFKC').replace(/\s+/gu, '').toUpperCase();
}
