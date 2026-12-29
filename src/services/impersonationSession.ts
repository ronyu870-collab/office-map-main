import { withRequestTimeout } from '@/src/lib/requestTimeout';
import { clearImpersonationView } from './impersonationState';
import type { Session } from '@supabase/supabase-js';
import { getSessionIdFromAccessToken, isUuid } from '@/src/utils/authSession';
import { parseUserRole } from '@/src/types/auth';
import {
  IMPERSONATION_REQUEST_HEADER, IMPERSONATION_SESSION_HEADER, STORAGE_KEY,
  readImpersonationState, setImpersonationTransition, type ImpersonationState,
} from './impersonationHeaders';

const endpoint = '/api/admin/impersonate';
const keyPrefix = 'colliers:simulation:';
export const simulationKey = (loginId: string) => keyPrefix + loginId;
const storageError = '浏览器无法保存模拟状态，请允许此网站使用会话存储后重试。';
const changed = '登录状态已变化，请重新进入管理后台。';

export type SimulationEmployee = {
  user_id: string;
  email: string;
  displayName: string;
  role: string;
};

function storeChecked(storage: Storage, key: string, value: string) {
  storage.setItem(key, value);
  if (storage.getItem(key) !== value) throw new Error(storageError);
}

export function assertSimulationStorage() {
  try {
    const probe = STORAGE_KEY + ':probe';
    for (const storage of [sessionStorage, localStorage]) {
      try { storeChecked(storage, probe, '1'); }
      finally { storage.removeItem(probe); }
    }
  } catch { throw new Error(storageError); }
}

export function rememberSimulation(state: ImpersonationState, broadcast = true) {
  try {
    storeChecked(sessionStorage, STORAGE_KEY, JSON.stringify(state));
    // Share only an opaque change marker between tabs on this Auth login.
    // The receiving tab must fetch the owner and role from the server.
    const marker = state.operationId
      ? ['pending', state.operationSeq, state.operationId, state.previousSessionId].join(':')
      : state.sessionId || 'pending';
    if (broadcast) storeChecked(localStorage, simulationKey(state.loginId), marker);
  } catch { throw new Error(storageError); }
}

export function forgetSimulation(loginId: string, broadcast = true) {
  clearImpersonationView();
  try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* A lost store cannot keep a previous login mounted. */ }
  if (broadcast && loginId) {
    try { localStorage.removeItem(simulationKey(loginId)); } catch { /* Other tabs still revalidate against the server. */ }
  }
}

export function pendingSimulation(credential: Session, targetUserId = 'pending'): ImpersonationState {
  return {
    adminUserId: credential.user.id, adminEmail: credential.user.email ?? '',
    loginId: getSessionIdFromAccessToken(credential.access_token) ?? '', sessionId: '',
    targetUserId, targetEmail: '', targetDisplayName: '', targetRole: 'viewer',
    startedAt: 0, expiresAt: 0,
  };
}

export function simulationMarker(credential: Session, value: string | null) {
  const state = pendingSimulation(credential);
  const [kind, seq, id, previous] = (value ?? '').split(':');
  if (kind === 'pending' && Number.isSafeInteger(Number(seq)) && Number(seq) > 0 && isUuid(id)) {
    state.operationSeq = Number(seq);
    state.operationId = id;
    if (isUuid(previous)) state.previousSessionId = previous;
  }
  return state;
}

/** Never reuse a tab's employee state for a new Auth login, even by the same admin. */
export function simulationForLogin(credential: Session): ImpersonationState | null {
  if (typeof window === 'undefined') return null;
  const loginId = getSessionIdFromAccessToken(credential.access_token);
  let state = readImpersonationState();
  if (state && ((state.adminUserId && credential.user.id !== state.adminUserId) || (state.loginId && state.loginId !== loginId))) {
    forgetSimulation('', false);
    state = null;
  }
  if (loginId) {
    let marker: string | null;
    try { marker = localStorage.getItem(simulationKey(loginId)); }
    catch { return state; }
    if (marker && marker !== state?.sessionId) {
      state = simulationMarker(credential, marker);
      rememberSimulation(state, false);
    }
  }
  return state;
}

export class SimulationRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function operatorSession(operatorId?: string, loginId?: string) {
  const { supabase } = await import('./supabaseClient');
  const { data, error } = await supabase.auth.getSession();
  const credential = data.session;
  if (!error && !credential) throw new SimulationRequestError('登录已过期，请重新登录。', 401);
  const currentLogin = getSessionIdFromAccessToken(credential?.access_token);
  if (error || !credential || !currentLogin || (operatorId && credential.user.id !== operatorId)
      || (loginId && currentLogin !== loginId)) throw new Error(changed);
  return credential;
}

function projection(state?: ImpersonationState | null): Record<string, string> {
  if (!state?.sessionId) return {};
  return { [IMPERSONATION_REQUEST_HEADER]: state.targetUserId, [IMPERSONATION_SESSION_HEADER]: state.sessionId };
}

async function control(credential: Session, path: string, state?: ImpersonationState | null, body?: object, signal?: AbortSignal) {
  // Include the body and the final identity check. A delayed success must
  // not switch an already paused tab into an unconfirmed projection.
  return withRequestTimeout(8_000, signal, async deadline => {
    const response = await fetch(endpoint + path, {
      headers: { Authorization: 'Bearer ' + credential.access_token, ...projection(state),
        ...(body && { 'Content-Type': 'application/json' }) },
      method: body ? 'POST' : 'GET', cache: 'no-store',
      body: body ? JSON.stringify(body) : undefined,
      signal: deadline,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new SimulationRequestError(typeof data?.error === 'string' ? data.error : '模拟请求失败，请稍后重试。', response.status);
    await operatorSession(credential.user.id, getSessionIdFromAccessToken(credential.access_token) ?? '');
    deadline.throwIfAborted();
    return data;
  }, '无法确认模拟操作，请稍后重试。');
}

function verifiedState(data: Record<string, unknown>, credential: Session): ImpersonationState {
  const loginId = getSessionIdFromAccessToken(credential.access_token);
  const role = parseUserRole(data?.role);
  const startedAt = Date.parse(String(data?.started_at));
  const expiresAt = Date.parse(String(data?.expires_at));
  if (!loginId || !role || data?.active !== true || data.admin_user_id !== credential.user.id || !isUuid(data.session_id)
    || !isUuid(data.user_id) || data.user_id === credential.user.id || typeof data.email !== 'string' || !data.email
    || !Number.isFinite(startedAt) || !Number.isFinite(expiresAt) || expiresAt <= startedAt || expiresAt <= Date.now()) {
    throw new Error('无法确认模拟身份，已暂停数据访问。');
  }
  return {
    loginId, adminUserId: credential.user.id, adminEmail: credential.user.email ?? '',
    targetUserId: data.user_id, targetEmail: data.email, targetRole: role,
    targetDisplayName: typeof data.displayName === 'string' && data.displayName.trim() || data.email,
    sessionId: data.session_id, startedAt, expiresAt,
    operationSeq: typeof data.operation_seq === 'number' ? data.operation_seq : undefined,
  };
}

export async function currentSimulation(credential: Session, expected?: ImpersonationState | null, signal?: AbortSignal) {
  const data = await control(credential, '?view=current', expected, undefined, signal);
  if (data?.active === false) return null;
  const state = verifiedState(data, credential);
  if (expected?.operationId && (!state.operationSeq || state.operationSeq < (expected.operationSeq ?? 0))) {
    throw new SimulationRequestError('上次操作仍在核验，请重试或退出模拟。', 409);
  }
  if (expected?.sessionId && (expected.sessionId !== state.sessionId || expected.targetUserId !== state.targetUserId)) {
    throw new SimulationRequestError('模拟会话已变化，请重新核验。', 409);
  }
  return state;
}

export async function simulationDirectory(state: ImpersonationState, signal: AbortSignal): Promise<SimulationEmployee[]> {
  const credential = await operatorSession(state.adminUserId, state.loginId);
  const data = await control(credential, '?view=directory', state, undefined, signal);
  if (data?.session_id !== state.sessionId || !Array.isArray(data.users)) throw new Error('无法加载可切换员工。');
  return data.users.filter((row: SimulationEmployee) => isUuid(row?.user_id) && row.user_id !== state.adminUserId
    && row.user_id !== state.targetUserId && typeof row.email === 'string' && typeof row.displayName === 'string' && parseUserRole(row.role));
}

export async function prepareSimulation(credential: Session, target: string, previous: ImpersonationState | null, signal: AbortSignal) {
  const lastSeq = previous?.operationSeq ?? (await control(credential, '?view=binding', null, undefined, signal))?.operation_seq;
  if (!Number.isSafeInteger(lastSeq) || lastSeq < 0) throw new Error('无法核验模拟操作顺序，请刷新后重试。');
  return { ...pendingSimulation(credential, target), operationSeq: lastSeq + 1, operationId: crypto.randomUUID(),
    previousSessionId: previous?.sessionId };
}

export async function cancelSimulation(credential: Session, pending: ImpersonationState) {
  const data = await control(credential, '', null, {
    action: 'impersonate_cancel', session_id: pending.previousSessionId ?? null,
    operation_seq: pending.operationSeq, operation_id: pending.operationId,
  });
  if (data?.ended !== true || data.operation_id !== pending.operationId) throw new Error('尚未确认退出，请重试。');
}

export async function changeSimulation(credential: Session, pending: ImpersonationState, previous: ImpersonationState | null, signal: AbortSignal) {
  const target = pending.targetUserId;
  const data = await control(credential, '', previous, {
    action: previous ? 'impersonate_switch' : 'impersonate_start',
    target_user_id: target, session_id: previous?.sessionId ?? null,
    operation_seq: pending.operationSeq, operation_id: pending.operationId,
  }, signal);
  const state = verifiedState(data, credential);
  if (state.operationSeq !== pending.operationSeq || state.targetUserId !== target || state.sessionId === previous?.sessionId) throw new Error('模拟用户与选择不一致，请重新核验。');
  return state;
}

export async function bindingForExit(credential: Session, signal?: AbortSignal) {
  const data = await control(credential, '?view=binding', null, undefined, signal);
  if (data?.session_id === null && data?.user_id === null) return null;
  if (!isUuid(data?.session_id) || !isUuid(data?.user_id)) throw new Error('尚未确认模拟会话。');
  return { ...pendingSimulation(credential, data.user_id), sessionId: data.session_id };
}

export async function endSimulation(credential: Session, state: ImpersonationState) {
  const data = await control(credential, '', state, {
    action: 'impersonate_end', target_user_id: state.targetUserId, session_id: state.sessionId,
  });
  if (data?.ended !== true || data.session_id !== state.sessionId) throw new Error('尚未确认退出，请重试。');
}

let busy = false;
export async function withSimulationLock<T>(run: () => Promise<T>): Promise<T> {
  const conflict = '另一项模拟操作正在进行，请稍后再试。';
  if (busy) throw new Error(conflict);
  busy = true;
  setImpersonationTransition(true);
  try {
    if (!navigator.locks?.request) return await run();
    return await navigator.locks.request('colliers:simulation-transition', { ifAvailable: true }, lock => {
      if (!lock) throw new Error(conflict);
      return run();
    });
  } finally {
    busy = false;
    setImpersonationTransition(false);
  }
}
