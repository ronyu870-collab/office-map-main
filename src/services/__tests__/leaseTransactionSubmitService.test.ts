/**
 * 租赁成交数据填报服务单元测试
 * @module services/__tests__/leaseTransactionSubmitService.test
 * @description 测试 leaseTransactionSubmitService 的所有服务函数
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as draftSubmission from '@/src/lib/drafts/submission';
import type { DraftDocument } from '@/src/lib/drafts/types';
import { draftIdentity } from '@/src/lib/drafts/identity';
import {
  checkDuplicate,
  checkFuzzyDuplicate,
  submitTransaction,
  getMySubmissions,
  getWeeklyProgress,
  updateTransaction,
} from '../leaseTransactionSubmitService';
import type {
  LeaseTransaction,
  WeeklyProgress,
} from '../../types/lease-transaction';

const adminRequest = vi.hoisted(() => vi.fn());
vi.mock('../adminSubmission', () => ({ adminSubmission: adminRequest }));

// Mock Supabase 客户端
vi.mock('../supabaseClient', () => ({
  supabase: {
    auth: { getSession: vi.fn() },
    rpc: vi.fn(),
    from: vi.fn(() => ({
      insert: vi.fn(() => ({
        select: vi.fn(() => ({
          single: vi.fn(),
        })),
      })),
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          order: vi.fn(),
          gte: vi.fn(() => ({
            lte: vi.fn(() => ({
              select: vi.fn(),
            })),
          })),
        })),
      })),
    })),
  },
}));

import { supabase } from '../supabaseClient';

// 获取 mock 函数的类型
const mockedSupabase = vi.mocked(supabase);

describe('leaseTransactionSubmitService', () => {
  // 在每个测试前重置所有 mock
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // 在每个测试后清理
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ========================================
  // 4.2 duplicate-check tests
  // ========================================
  describe('duplicate checks', () => {
    it('keeps deprecated checkDuplicate fail-open because it has no area input', async () => {
      const result = await checkDuplicate('测试公司', '测试楼宇', '2024Q1');

      expect(result).toEqual({ hasDuplicate: false, duplicates: [] });
      expect(mockedSupabase.rpc).not.toHaveBeenCalled();
    });

    it('returns no duplicate for invalid fuzzy-check input without querying', async () => {
      const result = await checkFuzzyDuplicate('测试公司', '测试楼宇', 0, '2024Q1');

      expect(result).toEqual({ hasDuplicate: false, duplicates: [] });
      expect(mockedSupabase.from).not.toHaveBeenCalled();
    });

    it('passes year and quarter separately, excludes the entire family and preserves match reasons', async () => {
      const row = {company:'甲',transaction_year:2023,transaction_quarter:'Q4',reasons:['相邻季度']};
      vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({data:{session:{access_token:'synthetic'}},error:null} as Awaited<ReturnType<typeof supabase.auth.getSession>>);
      const request = vi.spyOn(globalThis,'fetch').mockResolvedValueOnce(Response.json({duplicates:[row]}));
      const result = await checkFuzzyDuplicate('甲','乙',500,'2024Q1','family');
      expect(result).toEqual({hasDuplicate:true,duplicates:[row]});
      expect(request.mock.calls[0][0]).toBe('/api/lease-submission/duplicate-check');
      expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({
        p_company:'甲',p_building:'乙',p_area:500,p_year:2024,p_quarter:'Q1',p_exclude_family_id:'family',
      });
    });

    it.each([false, true])('exposes search unavailability without a duplicate decision (network failure: %s)', async networkFailure => {
      vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({data:{session:{access_token:'synthetic'}},error:null} as Awaited<ReturnType<typeof supabase.auth.getSession>>);
      const fetcher = vi.spyOn(globalThis,'fetch');
      if (networkFailure) fetcher.mockRejectedValueOnce(new TypeError('Network unavailable'));
      else fetcher.mockResolvedValueOnce(new Response(null,{status:503}));
      expect(await checkFuzzyDuplicate('测试公司','测试楼宇',500,'Q1',undefined,2024))
        .toEqual({hasDuplicate:false,duplicates:[],unavailable:true});
    });
  });

  // ========================================
  // 4.3 submitTransaction 函数测试
  // ========================================
  describe('submitTransaction', () => {
    const draft: DraftDocument = {
      ...draftIdentity(crypto.randomUUID(),'lease-submission','new:'+crypto.randomUUID()),
      id:crypto.randomUUID(),status:'active',version:3,updated_at:'2026-12-15T00:00:00Z',
      data:{},files:[],conflicts:[],conflict_count:0,
    };
    const creation: LeaseTransaction = {
      lease_start_month: null, is_lease_start_unknown: true,
      company:'示例公司', new_building:'示例楼宇',transaction_date:null,transaction_year:2024,transaction_quarter:'Q1',
      submitter_id:'user-123',submitter_name:'测试用户',
    };
    const created = { ...creation, id:crypto.randomUUID(), is_manual_building:false, is_manual_old_building:false,
      is_face_rent_estimated:false, is_effective_rent_estimated:false,
      original_submitter_id:creation.submitter_id,original_submitter_name:creation.submitter_name };

    it.each([
      {}, {lease_start_month:null, is_lease_start_unknown:false},
      {lease_start_month:'2027-01-01'}, {is_lease_start_unknown:true},
      {lease_start_month:'2027-01-01', is_lease_start_unknown:true},
      {lease_start_month:'2027-01-02', is_lease_start_unknown:false},
    ])('拒绝缺失或矛盾的新增起租信息 %o', async fields => {
      const input = {...creation, lease_start_month:undefined, is_lease_start_unknown:undefined, ...fields};
      expect(await submitTransaction(input)).toMatchObject({success:false,error:'请选择起租年月，或勾选未知'});
      expect(await submitTransaction(input,draft)).toMatchObject({success:false});
      expect(mockedSupabase.from).not.toHaveBeenCalled();
      expect(mockedSupabase.rpc).not.toHaveBeenCalled();
    });

    it('新增成交将精确版本交给业务事务生成正式编号，浏览器不指定主键', async () => {
      mockedSupabase.rpc.mockResolvedValueOnce({ data:created, error:null } as Awaited<ReturnType<typeof supabase.rpc>>);
      expect(await submitTransaction(creation,draft)).toEqual({success:true,data:created});
      expect(mockedSupabase.rpc).toHaveBeenCalledWith('submit_lease_transaction_draft_v1',{
        p_transaction:expect.objectContaining({company:creation.company,submitter_id:creation.submitter_id}),
        p_draft:{draft_pk:draft.id,draft_id:draft.draft_id,operation_id:draft.id,version:draft.version},
      });
      expect(mockedSupabase.rpc.mock.calls[0][1]?.p_transaction).not.toHaveProperty('id');
      expect(mockedSupabase.from).not.toHaveBeenCalled();
    });

    it.each([true,false])('回包丢失仅凭原编号和匹配版本查询成交，禁止退回普通插入，版本吻合 %s', async matches => {
      mockedSupabase.rpc.mockRejectedValueOnce(new TypeError('offline'));
      const receipt=vi.spyOn(draftSubmission,'draftSubmissionStatus').mockResolvedValueOnce({
        operation_id:draft.id,version:matches ? draft.version : draft.version+1,
        submitted_at:'2026-12-16T00:00:00Z',submission_id:created.id,
      });
      const eq=vi.fn(()=>({maybeSingle:async()=>({data:created,error:null})}));
      const insert=vi.fn();
      mockedSupabase.from=vi.fn().mockReturnValue({select:()=>({eq}),insert});
      const result=await submitTransaction(creation,draft);
      expect(result.success).toBe(matches);
      expect(receipt).toHaveBeenCalledWith(draft,draft.id);
      expect(insert).not.toHaveBeenCalled();
      if (matches) {
        expect(eq).toHaveBeenCalledWith('id',created.id);
        expect(result.data?.id).toEqual(created.id);
      } else expect(eq).not.toHaveBeenCalled();
    });

    it.each([
      {company:'其他企业'}, {new_building:'不同楼宇'}, {transaction_year:2025}, {area_sqm:110},
      {lease_start_month:'2026-02-01',is_lease_start_unknown:false}, {is_lease_start_unknown:false},
      {submitter_id:'other'}, {id:crypto.randomUUID()},
      {record_status:'voided'}, {record_status:'superseded'},
    ])('丢包后的成交不匹配时保留表单 %o', async difference => {
      mockedSupabase.rpc.mockRejectedValueOnce(new TypeError('offline'));
      const status=vi.spyOn(draftSubmission,'draftSubmissionStatus').mockResolvedValueOnce({
        operation_id:draft.id,version:draft.version,submitted_at:'2026-12-16T00:00:00Z',submission_id:created.id,
      });
      const eq=vi.fn(()=>({maybeSingle:async()=>({data:{...created,...difference},error:null})}));
      mockedSupabase.from=vi.fn().mockReturnValue({select:()=>({eq})});
      expect((await submitTransaction(creation,draft)).success).toBe(false);
      expect(status).toHaveBeenCalledWith(draft,draft.id);
      expect(mockedSupabase.rpc).toHaveBeenCalledTimes(1);
    });

    it.each(['active','voided','superseded'] as const)(
      '同一创建请求的正式回包只接受当前有效成交 %s', async record_status => {
        const data = {...created,record_status};
        mockedSupabase.rpc.mockResolvedValueOnce({data,error:null} as Awaited<ReturnType<typeof supabase.rpc>>);
        const result = await submitTransaction(creation,draft);
        expect(result.success).toBe(record_status === 'active');
        if (record_status !== 'active') expect(result.data).toBeUndefined();
        expect(mockedSupabase.rpc).toHaveBeenCalledTimes(1);
        expect(mockedSupabase.from).not.toHaveBeenCalled();
      });

    it.each([401,403,409])('HTTP %i 即使没有数据库错误码也不能沿用早先的创建回执', async status => {
      const receipt = vi.spyOn(draftSubmission,'draftSubmissionStatus');
      mockedSupabase.rpc
        .mockResolvedValueOnce({status,statusText:'Refused',count:null,data:null,
          error:{message:'refused',code:'',details:'',hint:''}} as Awaited<ReturnType<typeof supabase.rpc>>)
        .mockRejectedValueOnce(Object.assign(new Error('refused'),{status}));
      expect((await submitTransaction(creation,draft)).success).toBe(false);
      expect((await submitTransaction(creation,draft)).success).toBe(false);
      expect(receipt).not.toHaveBeenCalled();
      expect(mockedSupabase.rpc).toHaveBeenCalledTimes(2);
      expect(mockedSupabase.rpc).toHaveBeenNthCalledWith(2,'submit_lease_transaction_draft_v1',expect.any(Object));
      expect(mockedSupabase.from).not.toHaveBeenCalled();
    });

    it('无草稿重试沿用创建任务，不会因回包丢失转用无回执插入',async()=>{
      const task={draft_id:draft.draft_id,owner_id:draft.owner_id};
      mockedSupabase.rpc.mockRejectedValueOnce(Error('lost'))
        .mockResolvedValueOnce({data:{submission_id:created.id},error:null} as Awaited<ReturnType<typeof supabase.rpc>>);
      const eq=vi.fn(()=>({maybeSingle:async()=>({data:created,error:null})}));
      mockedSupabase.from=vi.fn().mockReturnValue({select:()=>({eq})});
      expect((await submitTransaction(creation,undefined,task)).success).toBe(true);
      expect(mockedSupabase.rpc).toHaveBeenNthCalledWith(1,'submit_lease_transaction_draft_v1',{
        p_transaction:expect.objectContaining({company:creation.company}),
        p_draft:{...task,operation_id:task.draft_id.slice(4)},
      });
      expect(mockedSupabase.rpc).toHaveBeenNthCalledWith(2,'lease_creation_receipt_v1',{
        p_task_id:task.draft_id.slice(4),p_transaction:expect.objectContaining({company:creation.company}),
      });
    });

    it('回查正式记录超时仍能原编号重试',async()=>{
      vi.useFakeTimers();
      try {
        mockedSupabase.rpc.mockRejectedValueOnce(Error('lost'));
        vi.spyOn(draftSubmission,'draftSubmissionStatus').mockResolvedValueOnce({
          operation_id:draft.id,version:draft.version,submitted_at:'2026-12-16T00:00:00Z',submission_id:created.id,
        });
        mockedSupabase.from=vi.fn().mockReturnValue({select:()=>({eq:()=>({maybeSingle:()=>new Promise(()=>{})})})});
        const pending=submitTransaction(creation,draft);
        await vi.advanceTimersByTimeAsync(2000);
        expect((await pending).success).toBe(false);
        expect(mockedSupabase.rpc).toHaveBeenCalledTimes(1);
      } finally { vi.useRealTimers(); }
    });

    it('明确拒绝版本冲突，不能用更早的回执掩盖', async () => {
      mockedSupabase.rpc.mockResolvedValueOnce({ data:null, error:{code:'40001'} } as Awaited<ReturnType<typeof supabase.rpc>>);
      const receipt=vi.spyOn(draftSubmission,'draftSubmissionStatus');
      expect((await submitTransaction(creation,draft)).success).toBe(false);
      expect(receipt).not.toHaveBeenCalled();
      expect(mockedSupabase.from).not.toHaveBeenCalled();
    });

    /**
     * 测试成功提交有效数据
     * Validates: Requirements 3.1, 3.2, 3.3
     */
    it.each([[2023,'Q2'],[2024,'2024Q1'],[2024,'Q4'],[2025,'Q1']] as const)('persists %i %s as separate year and quarter', async (year, quarter) => {
      const mockInsertedData = {
        id: 'uuid-new',
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_date: null,
        is_manual_building:true, is_manual_old_building:true, is_face_rent_estimated:true, is_effective_rent_estimated:true,
        transaction_year: year,
        transaction_quarter: quarter,
        submitter_id: 'user-123',
        submitter_name: '测试用户',
        created_at: '2024-03-15T10:00:00Z',
      };

      // Mock insert 链式调用
      const mockInsert = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: mockInsertedData,
            error: null,
          }),
        }),
      });

      mockedSupabase.from = vi.fn().mockReturnValue({
        insert: mockInsert,
      });

      const transaction: LeaseTransaction = {
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_date: null,
        is_manual_building:true, is_manual_old_building:true, is_face_rent_estimated:true, is_effective_rent_estimated:true,
        transaction_year: year,
        industry:"旧行业", sub_industry:"旧子行业", lease_start_month:"2027-01-01", is_lease_start_unknown:false,
        transaction_quarter: quarter,
        submitter_id: 'user-123',
        submitter_name: '测试用户',
      };

      const result = await submitTransaction(transaction);

      expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({industry:null,sub_industry:null,lease_start_month:"2027-01-01",is_lease_start_unknown:false,is_manual_building:true,is_manual_old_building:true,is_face_rent_estimated:true,is_effective_rent_estimated:true,transaction_year: year, transaction_quarter: quarter.slice(-2)}));
      expect(result.success).toBe(true);
      expect(result.data).toBeDefined();
      expect(result.data?.id).toBe('uuid-new');
      expect(result.data?.company).toBe('测试公司');
    });

    /**
     * 测试必填字段缺失时的失败情况 - 缺少 company
     * Validates: Requirements 8.1, 8.2
     */
    it('should fail when company is missing', async () => {
      const transaction = {
        lease_start_month: null, is_lease_start_unknown: true,
        new_building: '测试楼宇',
        transaction_date: '2024-03-15',
        transaction_year: 2024,
        transaction_quarter: '2024Q1',
        submitter_id: 'user-123',
        submitter_name: '测试用户',
      } as LeaseTransaction;

      const result = await submitTransaction(transaction);

      expect(result.success).toBe(false);
      expect(result.error).toContain('缺少必填字段');
      expect(result.error).toContain('company');
    });

    /**
     * 测试必填字段缺失时的失败情况 - 缺少 new_building
     * Validates: Requirements 8.1, 8.2
     */
    it('should fail when new_building is missing', async () => {
      const transaction = {
        lease_start_month: null, is_lease_start_unknown: true,
        company: '测试公司',
        transaction_date: '2024-03-15',
        transaction_year: 2024,
        transaction_quarter: '2024Q1',
        submitter_id: 'user-123',
        submitter_name: '测试用户',
      } as LeaseTransaction;

      const result = await submitTransaction(transaction);

      expect(result.success).toBe(false);
      expect(result.error).toContain('缺少必填字段');
      expect(result.error).toContain('new_building');
    });

    /**
     * 测试必填字段缺失时的失败情况 - 缺少 transaction_date
     * Validates: Requirements 8.1, 8.2
     */
    it('should allow transaction_date to be omitted because year and quarter are canonical', async () => {
      const mockInsert = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: { id: 'uuid-new' },
            error: null,
          }),
        }),
      });
      mockedSupabase.from = vi.fn().mockReturnValue({ insert: mockInsert });

      const transaction = {
        lease_start_month: null, is_lease_start_unknown: true,
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_year: 2024,
        transaction_quarter: '2024Q1',
        submitter_id: 'user-123',
        submitter_name: '测试用户',
      } as LeaseTransaction;

      const result = await submitTransaction(transaction);

      expect(result.success).toBe(true);
      expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({ transaction_date: null }));
    });

    it('falls back cleanly when is_manual_building columns are not yet in the PostgREST schema cache', async () => {
      const mockInsert = vi.fn()
        .mockReturnValueOnce({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: null,
              error: { code: 'PGRST204', message: "Could not find the 'is_manual_building' column of 'lease_transactions' in the schema cache" },
            }),
          }),
        })
        .mockReturnValueOnce({
          select: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: { id: 'uuid-fallback' },
              error: null,
            }),
          }),
        });
      mockedSupabase.from = vi.fn().mockReturnValue({ insert: mockInsert });

      const result = await submitTransaction({
        lease_start_month: null, is_lease_start_unknown: true,
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_year: 2026,
        transaction_quarter: 'Q4',
        is_manual_building: true,
        submitter_id: 'user-123',
        submitter_name: '测试用户',
      } as LeaseTransaction);

      expect(result.success).toBe(true);
      expect(mockInsert).toHaveBeenCalledTimes(2);
      expect(mockInsert.mock.calls[1][0]).not.toHaveProperty('is_manual_building');
      expect(mockInsert.mock.calls[1][0]).not.toHaveProperty('is_manual_old_building');
    });

    /**
     * 测试必填字段缺失时的失败情况 - 缺少 submitter_id
     * Validates: Requirements 8.1, 8.2
     */
    it('should fail when submitter_id is missing', async () => {
      const transaction = {
        lease_start_month: null, is_lease_start_unknown: true,
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_date: '2024-03-15',
        transaction_year: 2024,
        transaction_quarter: '2024Q1',
        submitter_name: '测试用户',
      } as LeaseTransaction;

      const result = await submitTransaction(transaction);

      expect(result.success).toBe(false);
      expect(result.error).toContain('缺少必填字段');
      expect(result.error).toContain('submitter_id');
    });

    /**
     * 测试数值字段无效时的失败情况 - area_sqm 为 NaN
     * Validates: Requirements 8.3
     */
    it('should fail when area_sqm is NaN', async () => {
      const transaction: LeaseTransaction = {
        lease_start_month: null, is_lease_start_unknown: true,
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_date: '2024-03-15',
        transaction_year: 2024,
        transaction_quarter: '2024Q1',
        submitter_id: 'user-123',
        submitter_name: '测试用户',
        area_sqm: NaN,
      };

      const result = await submitTransaction(transaction);

      expect(result.success).toBe(false);
      expect(result.error).toContain('格式错误');
    });

    /**
     * 测试数值字段无效时的失败情况 - face_rent 为无效类型
     * Validates: Requirements 8.3
     */
    it('should fail when face_rent is invalid type', async () => {
      const transaction: LeaseTransaction = {
        lease_start_month: null, is_lease_start_unknown: true,
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_date: '2024-03-15',
        transaction_year: 2024,
        transaction_quarter: '2024Q1',
        submitter_id: 'user-123',
        submitter_name: '测试用户',
        face_rent: 'invalid' as unknown as number,
      };

      const result = await submitTransaction(transaction);

      expect(result.success).toBe(false);
      expect(result.error).toContain('格式错误');
    });

    it('should reject an effective rent above 1000 yuan per sqm per month', async () => {
      const transaction: LeaseTransaction = {
        lease_start_month: null, is_lease_start_unknown: true,
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_date: '2024-03-15',
        transaction_year: 2024,
        transaction_quarter: '2024Q1',
        submitter_id: 'user-123',
        submitter_name: '测试用户',
        effective_rent: 6205,
      };

      const result = await submitTransaction(transaction);

      expect(result.success).toBe(false);
      expect(result.error).toBe('有效租金不得超过 1000 元/㎡/月，请核对金额或单位后修改。');
    });

    it('should reject a face rent above 1000 yuan per sqm per month', async () => {
      const transaction: LeaseTransaction = {
        lease_start_month: null, is_lease_start_unknown: true,
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_date: '2024-03-15',
        transaction_year: 2024,
        transaction_quarter: '2024Q1',
        submitter_id: 'user-123',
        submitter_name: '测试用户',
        face_rent: 1000.01,
      };

      const result = await submitTransaction(transaction);

      expect(result.success).toBe(false);
      expect(result.error).toBe('表面租金不得超过 1000 元/㎡/月，请核对金额或单位后修改。');
    });

    it('should reject an effective rent above the face rent', async () => {
      const transaction: LeaseTransaction = {
        lease_start_month: null, is_lease_start_unknown: true,
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_date: '2024-03-15',
        transaction_year: 2024,
        transaction_quarter: '2024Q1',
        submitter_id: 'user-123',
        submitter_name: '测试用户',
        face_rent: 100,
        effective_rent: 100.01,
      };

      const result = await submitTransaction(transaction);

      expect(result.success).toBe(false);
      expect(result.error).toBe('有效租金不能高于表面租金，请核对填写内容后修改。');
    });

    /**
     * 测试年份季度不一致时的失败情况
     * Validates: Requirements 8.1, 8.3
     */
    it('should reject an invalid quarter format', async () => {
      const transaction: LeaseTransaction = {
        lease_start_month: null, is_lease_start_unknown: true,
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_year: 2024,
        transaction_quarter: '2024-Q1',
        submitter_id: 'user-123',
        submitter_name: '测试用户',
      };

      const result = await submitTransaction(transaction);

      expect(result.success).toBe(false);
      expect(result.error).toContain('成交季度格式错误');
    });

    /**
     * 测试年份季度一致时可以成功提交
     * Validates: Requirements 8.1, 8.3
     */
    it('should succeed when year and quarter are consistent', async () => {
      const mockInsertedData = {
        id: 'uuid-new',
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_date: '2024-03-15',
        transaction_year: 2024,
        transaction_quarter: '2024Q1',
        submitter_id: 'user-123',
        submitter_name: '测试用户',
      };

      const mockInsert = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: mockInsertedData,
            error: null,
          }),
        }),
      });

      mockedSupabase.from = vi.fn().mockReturnValue({
        insert: mockInsert,
      });

      const transaction: LeaseTransaction = {
        lease_start_month: null, is_lease_start_unknown: true,
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_date: '2024-03-15',
        transaction_year: 2024,
        transaction_quarter: '2024Q1',
        submitter_id: 'user-123',
        submitter_name: '测试用户',
      };

      const result = await submitTransaction(transaction);

      expect(result.success).toBe(true);
    });

    /**
     * 测试数据库插入失败时的错误处理
     * Validates: Requirements 3.4
     */
    it('should handle database insertion error', async () => {
      const mockInsert = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: null,
            error: { message: 'Database error' },
          }),
        }),
      });

      mockedSupabase.from = vi.fn().mockReturnValue({
        insert: mockInsert,
      });

      const transaction: LeaseTransaction = {
        lease_start_month: null, is_lease_start_unknown: true,
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_date: '2024-03-15',
        transaction_year: 2024,
        transaction_quarter: '2024Q1',
        submitter_id: 'user-123',
        submitter_name: '测试用户',
      };

      const result = await submitTransaction(transaction);

      expect(result.success).toBe(false);
      expect(result.error).toContain('数据库插入失败');
    });

    /**
     * 测试可选数值字段为 null 时可以成功提交
     * Validates: Requirements 8.3
     */
    it('should succeed when optional numeric fields are null', async () => {
      const mockInsertedData = {
        id: 'uuid-new',
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_date: '2024-03-15',
        transaction_year: 2024,
        transaction_quarter: '2024Q1',
        submitter_id: 'user-123',
        submitter_name: '测试用户',
        area_sqm: null,
        face_rent: null,
      };

      const mockInsert = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: mockInsertedData,
            error: null,
          }),
        }),
      });

      mockedSupabase.from = vi.fn().mockReturnValue({
        insert: mockInsert,
      });

      const transaction: LeaseTransaction = {
        lease_start_month: null, is_lease_start_unknown: true,
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_date: '2024-03-15',
        transaction_year: 2024,
        transaction_quarter: '2024Q1',
        submitter_id: 'user-123',
        submitter_name: '测试用户',
        area_sqm: null,
        face_rent: null,
      };

      const result = await submitTransaction(transaction);

      expect(result.success).toBe(true);
    });

    /**
     * 测试可选数值字段为有效数字时可以成功提交
     * Validates: Requirements 8.3
     */
    it('should succeed when optional numeric fields are valid numbers', async () => {
      const mockInsertedData = {
        id: 'uuid-new',
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_date: '2024-03-15',
        transaction_year: 2024,
        transaction_quarter: '2024Q1',
        submitter_id: 'user-123',
        submitter_name: '测试用户',
        area_sqm: 500.5,
        face_rent: 8.5,
        lease_term_months: 36,
        fit_out_months: 2,
        rent_free_months: 1,
        effective_rent: 7.5,
        is_manual_building: true,
      };

      const mockInsert = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: mockInsertedData,
            error: null,
          }),
        }),
      });

      mockedSupabase.from = vi.fn().mockReturnValue({
        insert: mockInsert,
      });

      const transaction: LeaseTransaction = {
        lease_start_month: null, is_lease_start_unknown: true,
        company: '测试公司',
        new_building: '测试楼宇',
        transaction_date: '2024-03-15',
        transaction_year: 2024,
        transaction_quarter: '2024Q1',
        submitter_id: 'user-123',
        submitter_name: '测试用户',
        area_sqm: 500.5,
        face_rent: 8.5,
        lease_term_months: 36,
        fit_out_months: 2,
        rent_free_months: 1,
        effective_rent: 7.5,
        is_manual_building: true,
      };

      const result = await submitTransaction(transaction);

      expect(result.success).toBe(true);
    });
  });

  const originalVersion = { family_id: 'family', version_no: 1, record_status: 'active' };
  function revisedRow(stored: { id: string }, patch: object) {
    return { ...stored, ...patch, id: 'v2', supersedes_id: stored.id, version_no: 2, updated_at: '2026-12-16T01:00:00Z' };
  }

  describe.each(['editor', 'admin'])('%s 修订回执', role => {
    const stored = { ...originalVersion, id:'v1', submitter_id:'user-123', updated_at:'2026-12-15T01:00:00Z',
      lease_start_month:'2027-01-01', is_lease_start_unknown:false };
    const patch = { lease_start_month:'2027-02-01', is_lease_start_unknown:false, company:'新公司',
      area_sqm:250, is_manual_building:true, face_rent:160, remarks:null };
    const revised = revisedRow(stored, patch);
    async function edit(data: unknown) {
      const user = role === 'admin' ? 'manager' : stored.submitter_id;
      vi.mocked(supabase.auth.getSession).mockResolvedValue({
        data:{session:{user:{id:user}}}, error:null,
      } as Awaited<ReturnType<typeof supabase.auth.getSession>>);
      const query = (row:unknown) => ({select:()=>({eq:()=>({single:async()=>({data:row,error:null})})})});
      mockedSupabase.from = vi.fn().mockReturnValueOnce(query({role})).mockReturnValueOnce(query(stored));
      if (role === 'admin') adminRequest.mockResolvedValueOnce(data);
      else mockedSupabase.rpc = vi.fn().mockResolvedValueOnce({data,error:null});
      return updateTransaction(stored.id, patch, user, stored.updated_at);
    }
    it.each([
      stored, { id:stored.id }, { record_status:'superseded' }, { supersedes_id:'other' },
      { version_no:1 }, { version_no:3 }, { family_id:'other' }, { submitter_id:'manager' },
      { updated_at:stored.updated_at }, { lease_start_month:stored.lease_start_month },
      { is_lease_start_unknown:true }, { company:'旧公司' }, { area_sqm:200 }, { face_rent:150 }, { remarks:undefined },
    ])('拒绝旧记录、错误版本或字段不符 %#', async mismatch => {
      const result = await edit({...revised, ...mismatch});
      expect(result).toMatchObject({ success:false, error:expect.stringMatching(/未能确认.*核对.*重试/) });
      expect(result.data).toBeUndefined();
    });
    it('确认内容一致的下一版', async () => {
      expect(await edit(revised)).toEqual({ success:true, data:revised });
    });
  });

  it('管理员代改他人的实时成交时使用修订接口，保留原录入人和理由', async () => {
    const stored = { ...originalVersion, id:'v1', submitter_id:'reporter', updated_at:'2026-12-15T01:00:00Z' };
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data:{session:{user:{id:'manager'}}}, error:null,
    } as Awaited<ReturnType<typeof supabase.auth.getSession>>);
    const query = (data:unknown) => ({select:()=>({eq:()=>({single:async()=>({data,error:null})})})});
    mockedSupabase.from=vi.fn().mockReturnValueOnce(query({role:'admin'})).mockReturnValueOnce(query(stored));
    adminRequest.mockResolvedValueOnce(revisedRow(stored, {
      modified_by:'manager', modification_reason:'面积复核', area_sqm:456, is_manual_building:true,
      lease_start_month:null, is_lease_start_unknown:true, transaction_date:'2026-10-15',
    }));
    const result=await updateTransaction(stored.id,{
      industry:'', sub_industry:'', lease_start_month:null, is_lease_start_unknown:true,
      transaction_date:'2026-10-15',area_sqm:456,is_manual_building:true,modification_reason:'面积复核',
      submitter_id:'manager',
    },'manager',stored.updated_at);
    expect(adminRequest).toHaveBeenCalledWith('lease-submission/revise',{
      p_source_id:'v1',p_expected_updated_at:stored.updated_at,p_reason:'面积复核',
      p_patch:{area_sqm:456,lease_start_month:null,is_lease_start_unknown:true,transaction_date:'2026-10-15',is_manual_building:true},p_request_id:expect.any(String),
    },'manager');
    expect(result).toMatchObject({success:true,data:{id:'v2',version_no:2,submitter_id:'reporter',modified_by:'manager'}});
  });

  it('普通用户修订遇到旧版数据库 INVALID_LEASE_PATCH 时剥离手工楼宇标记后重试', async () => {
    const stored = { ...originalVersion, id: 'v1', submitter_id: 'user-123', updated_at: '2026-12-15T01:00:00Z' };
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: { user: { id: 'user-123' } } },
      error: null,
    } as Awaited<ReturnType<typeof supabase.auth.getSession>>);
    const query = (data: unknown) => ({ select: () => ({ eq: () => ({ single: async () => ({ data, error: null }) }) }) });
    mockedSupabase.from = vi.fn().mockReturnValueOnce(query({ role: 'broker' })).mockReturnValueOnce(query(stored));
    const rpcSpy = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'INVALID_LEASE_PATCH' } })
      .mockResolvedValueOnce({ data: revisedRow(stored, { lease_term_months: 4 }), error: null });
    mockedSupabase.rpc = rpcSpy;

    const result = await updateTransaction(stored.id, {
      lease_term_months: 4,
      is_manual_building: false,
      is_manual_old_building: false,
    }, 'user-123', stored.updated_at);

    expect(result.success).toBe(true);
    expect(result.data?.id).toBe('v2');
    expect(rpcSpy).toHaveBeenCalledTimes(2);
    expect(rpcSpy).toHaveBeenNthCalledWith(2, 'revise_lease_transaction_v1', expect.objectContaining({
      p_source_id: 'v1',
      p_patch: { lease_term_months: 4 },
    }));
  });

  describe('updateTransaction date preservation', () => {
    const known = {lease_start_month:'2027-01-01', is_lease_start_unknown:false};
    const unknown = {lease_start_month:null, is_lease_start_unknown:true};
    const blank = {lease_start_month:null, is_lease_start_unknown:false};
    it.each([
      [blank, {lease_start_month:known.lease_start_month}, false],
      [blank, {is_lease_start_unknown:true}, false],
      [blank, {...known, is_lease_start_unknown:true}, false],
      [known, blank, false], [unknown, blank, false], [blank, blank, true],
      [known, unknown, true], [unknown, known, true], [known, {}, true],
    ] as const)('修订起租信息 %o → %o，允许 %s', async (prior, fields, allowed) => {
      const stored = {...originalVersion,id:'lease-1',submitter_id:'user-123',updated_at:'2026-12-15T01:00:00Z', ...prior};
      vi.mocked(supabase.auth.getSession).mockResolvedValue({
        data:{session:{user:{id:stored.submitter_id}}}, error:null,
      } as Awaited<ReturnType<typeof supabase.auth.getSession>>);
      const query = (data:unknown) => ({select:()=>({eq:()=>({single:async()=>({data,error:null})})})});
      mockedSupabase.from=vi.fn().mockReturnValueOnce(query({role:'editor'})).mockReturnValueOnce(query(stored));
      const patch = {remarks:'更新备注', ...fields};
      mockedSupabase.rpc=vi.fn().mockResolvedValue({data:revisedRow(stored, patch),error:null});
      const result = await updateTransaction(stored.id, patch, stored.submitter_id, stored.updated_at);
      expect(result.success).toBe(allowed);
      if (allowed) expect(mockedSupabase.rpc).toHaveBeenCalledWith('revise_lease_transaction_v1',expect.objectContaining({p_patch:patch}));
      else expect(mockedSupabase.rpc).not.toHaveBeenCalled();
    });

    it.each([undefined, null, '2024-03-17'])('handles an edit date of %s without losing the stored date', async (date) => {
      const stored = {
        ...originalVersion, id: 'lease-1', submitter_id: 'user-123', transaction_date: '2024-03-15',
        updated_at: '2024-03-16T00:00:00Z', remarks: 'Previous note',
      };
      vi.mocked(supabase.auth.getSession).mockResolvedValue({
        data: { session: { user: { id: stored.submitter_id } } },
        error: null,
      } as Awaited<ReturnType<typeof supabase.auth.getSession>>);
      const selectRow = (data: unknown) => ({ eq: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({ data, error: null }),
      }) });
      const patch = date ? { remarks: 'Updated note', transaction_date: date } : { remarks: 'Updated note' };
      mockedSupabase.rpc = vi.fn().mockResolvedValue({ data: { ...revisedRow(stored, patch), id: 'lease-2' }, error: null });
      mockedSupabase.from = vi.fn()
        .mockReturnValueOnce({ select: vi.fn(() => selectRow({ role: 'editor' })) })
        .mockReturnValueOnce({ select: vi.fn(() => selectRow(stored)) });

      const result = await updateTransaction(stored.id, { remarks: 'Updated note', transaction_date: date }, stored.submitter_id, stored.updated_at);

      expect(mockedSupabase.rpc).toHaveBeenCalledWith('revise_lease_transaction_v1', {
        p_source_id: stored.id, p_expected_updated_at: stored.updated_at, p_patch: patch, p_request_id: expect.any(String),
      });
      expect(result.data?.id).toBe('lease-2');
      expect(result).toMatchObject({ success: true, data: { transaction_date: date ?? stored.transaction_date, remarks: 'Updated note' } });
    });
  });

  // ========================================
  // 4.4 getMySubmissions tests
  // ========================================
  describe('getMySubmissions', () => {
    function mockSubmissionQuery(result: { data: unknown; error: unknown }) {
      const limit = vi.fn().mockResolvedValue(result);
      const order = vi.fn().mockReturnValue({ limit });
      const eq = vi.fn().mockReturnValue({ order });
      const select = vi.fn().mockReturnValue({ eq });
      mockedSupabase.from = vi.fn().mockReturnValue({ select });
      return { select, eq, order, limit };
    }

    it('returns submissions for the user', async () => {
      const submissions = [
        { id: 'uuid-1', company: '公司A', submitter_id: 'user-123' },
        { id: 'uuid-2', company: '公司B', submitter_id: 'user-123' },
      ];
      mockSubmissionQuery({ data: submissions, error: null });

      const result = await getMySubmissions('user-123');

      expect(result).toHaveLength(2);
      expect(result[0].company).toBe('公司A');
    });

    it('rejects a missing user id', async () => {
      await expect(getMySubmissions('')).rejects.toThrow('用户 ID 为必填参数');
    });

    it('rejects a whitespace-only user id', async () => {
      await expect(getMySubmissions('   ')).rejects.toThrow('用户 ID 为必填参数');
    });

    it('orders newest first and caps history at 200 rows', async () => {
      const query = mockSubmissionQuery({ data: [], error: null });

      await getMySubmissions('user-123');

      expect(query.order).toHaveBeenCalledWith('created_at', { ascending: false });
      expect(query.limit).toHaveBeenCalledWith(200);
      expect(mockedSupabase.from).toHaveBeenCalledWith('lease_transactions_active_v1');
    });

    it('surfaces database query errors', async () => {
      mockSubmissionQuery({
        data: null,
        error: { code: 'PGRST301', message: 'Connection timeout' },
      });

      await expect(getMySubmissions('user-123')).rejects.toThrow('数据库连接超时');
    });

    it('trims the user id before querying', async () => {
      const query = mockSubmissionQuery({ data: [], error: null });

      await getMySubmissions('  user-123  ');

      expect(query.eq).toHaveBeenCalledWith('submitter_id', 'user-123');
    });
  });

  // ========================================
  // 4.5 getWeeklyProgress 函数测试
  // ========================================
  describe('getWeeklyProgress', () => {
    /**
     * 测试成功获取周进度
     * Validates: Requirements 5.1, 5.2, 5.3
     */
    it('should return progress with correct structure', async () => {
      // Mock 链式调用: from().select().eq().gte().lte()
      const mockLte = vi.fn().mockResolvedValue({
        count: 1,
        error: null,
      });

      const mockGte = vi.fn().mockReturnValue({
        lte: mockLte,
      });

      const mockEq = vi.fn().mockReturnValue({
        gte: mockGte,
      });

      const mockSelect = vi.fn().mockReturnValue({
        eq: mockEq,
      });

      mockedSupabase.from = vi.fn().mockReturnValue({
        select: mockSelect,
      });

      const result = await getWeeklyProgress('user-123');

      expect(result).toHaveProperty('submittedCount');
      expect(result).toHaveProperty('targetCount');
      expect(result).toHaveProperty('percentage');
      expect(result.targetCount).toBe(2);
    });

    /**
     * 测试返回结果结构正确
     * Validates: Requirements 5.3
     */
    it('should return WeeklyProgress interface compliant object', async () => {
      const mockLte = vi.fn().mockResolvedValue({
        count: 2,
        error: null,
      });

      const mockGte = vi.fn().mockReturnValue({
        lte: mockLte,
      });

      const mockEq = vi.fn().mockReturnValue({
        gte: mockGte,
      });

      const mockSelect = vi.fn().mockReturnValue({
        eq: mockEq,
      });

      mockedSupabase.from = vi.fn().mockReturnValue({
        select: mockSelect,
      });

      const result: WeeklyProgress = await getWeeklyProgress('user-123');

      expect(typeof result.submittedCount).toBe('number');
      expect(typeof result.targetCount).toBe('number');
      expect(typeof result.percentage).toBe('number');
      expect(result.targetCount).toBe(2);
    });

    /**
     * 测试完成百分比计算正确 - 0 条提交
     * Validates: Requirements 5.3, 5.5
     */
    it('should calculate percentage correctly with 0 submissions', async () => {
      const mockLte = vi.fn().mockResolvedValue({
        count: 0,
        error: null,
      });

      const mockGte = vi.fn().mockReturnValue({
        lte: mockLte,
      });

      const mockEq = vi.fn().mockReturnValue({
        gte: mockGte,
      });

      const mockSelect = vi.fn().mockReturnValue({
        eq: mockEq,
      });

      mockedSupabase.from = vi.fn().mockReturnValue({
        select: mockSelect,
      });

      const result = await getWeeklyProgress('user-with-no-submissions');

      expect(result.submittedCount).toBe(0);
      expect(result.percentage).toBe(0);
    });

    /**
     * 测试完成百分比计算正确 - 1 条提交
     * Validates: Requirements 5.3, 5.5
     */
    it('should calculate percentage correctly with 1 submission', async () => {
      const mockLte = vi.fn().mockResolvedValue({
        count: 1,
        error: null,
      });

      const mockGte = vi.fn().mockReturnValue({
        lte: mockLte,
      });

      const mockEq = vi.fn().mockReturnValue({
        gte: mockGte,
      });

      const mockSelect = vi.fn().mockReturnValue({
        eq: mockEq,
      });

      mockedSupabase.from = vi.fn().mockReturnValue({
        select: mockSelect,
      });

      const result = await getWeeklyProgress('user-with-1-submission');

      expect(result.submittedCount).toBe(1);
      expect(result.percentage).toBe(50);
    });

    /**
     * 测试完成百分比计算正确 - 2 条提交
     * Validates: Requirements 5.3, 5.5
     */
    it('should calculate percentage correctly with 2 submissions', async () => {
      const mockLte = vi.fn().mockResolvedValue({
        count: 2,
        error: null,
      });

      const mockGte = vi.fn().mockReturnValue({
        lte: mockLte,
      });

      const mockEq = vi.fn().mockReturnValue({
        gte: mockGte,
      });

      const mockSelect = vi.fn().mockReturnValue({
        eq: mockEq,
      });

      mockedSupabase.from = vi.fn().mockReturnValue({
        select: mockSelect,
      });

      const result = await getWeeklyProgress('user-with-2-submissions');

      expect(result.submittedCount).toBe(2);
      expect(result.percentage).toBe(100);
    });

    /**
     * 测试完成百分比计算正确 - 超过目标数量
     * Validates: Requirements 5.3, 5.5
     */
    it('should cap percentage at 100 when submissions exceed target', async () => {
      const mockLte = vi.fn().mockResolvedValue({
        count: 5,
        error: null,
      });

      const mockGte = vi.fn().mockReturnValue({
        lte: mockLte,
      });

      const mockEq = vi.fn().mockReturnValue({
        gte: mockGte,
      });

      const mockSelect = vi.fn().mockReturnValue({
        eq: mockEq,
      });

      mockedSupabase.from = vi.fn().mockReturnValue({
        select: mockSelect,
      });

      const result = await getWeeklyProgress('user-with-5-submissions');

      expect(result.submittedCount).toBe(5);
      expect(result.percentage).toBe(100); // 上限为 100
    });

    /**
     * 测试参数缺失时的错误抛出
     * Validates: Requirements 5.2, 5.7
     */
    it('should throw error when userId is missing', async () => {
      await expect(getWeeklyProgress('')).rejects.toThrow('用户 ID 为必填参数');
    });

    /**
     * 测试参数为空白字符串时的错误抛出
     * Validates: Requirements 5.2, 5.7
     */
    it('should throw error when userId is whitespace only', async () => {
      await expect(getWeeklyProgress('   ')).rejects.toThrow('用户 ID 为必填参数');
    });

    /**
     * 测试数据库查询失败时的错误处理
     * Validates: Requirements 5.7
     */
    it('should handle database query error', async () => {
      const mockLte = vi.fn().mockResolvedValue({
        count: null,
        error: { code: 'PGRST301', message: 'Connection timeout' },
      });

      const mockGte = vi.fn().mockReturnValue({
        lte: mockLte,
      });

      const mockEq = vi.fn().mockReturnValue({
        gte: mockGte,
      });

      const mockSelect = vi.fn().mockReturnValue({
        eq: mockEq,
      });

      mockedSupabase.from = vi.fn().mockReturnValue({
        select: mockSelect,
      });

      await expect(getWeeklyProgress('user-123')).rejects.toThrow();
    });

    /**
     * 测试 userId 会被 trim 处理
     * Validates: Requirements 5.2
     */
    it('should trim userId before query', async () => {
      const mockEq = vi.fn().mockReturnValue({
        gte: vi.fn().mockReturnValue({
          lte: vi.fn().mockResolvedValue({
            count: 0,
            error: null,
          }),
        }),
      });

      const mockSelect = vi.fn().mockReturnValue({
        eq: mockEq,
      });

      mockedSupabase.from = vi.fn().mockReturnValue({
        select: mockSelect,
      });

      await getWeeklyProgress('  user-123  ');

      expect(mockEq).toHaveBeenCalledWith('submitter_id', 'user-123');
    });

    /**
     * 测试周起止时间计算正确（周一至周日）
     * Validates: Requirements 5.4
     */
    it('should calculate week range from Monday to Sunday', async () => {
      const mockLte = vi.fn().mockResolvedValue({
        count: 0,
        error: null,
      });

      const mockGte = vi.fn().mockReturnValue({
        lte: mockLte,
      });

      const mockEq = vi.fn().mockReturnValue({
        gte: mockGte,
      });

      const mockSelect = vi.fn().mockReturnValue({
        eq: mockEq,
      });

      mockedSupabase.from = vi.fn().mockReturnValue({
        select: mockSelect,
      });

      await getWeeklyProgress('user-123');

      // 验证 gte 和 lte 被调用（说明周范围计算被执行）
      expect(mockGte).toHaveBeenCalled();
    });
  });
});
