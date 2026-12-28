import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ImgHTMLAttributes } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const replace = vi.fn();
let sessionState: { session: { sessionId?: string; user: { app_metadata?: { must_change_password?: boolean } } } | null } = { session: null };

vi.mock("next/image", () => ({
  default: (props: ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean; unoptimized?: boolean; fill?: boolean }) => {
    const { priority: _p, unoptimized: _u, fill: _f, ...rest } = props;
    return <img {...rest} alt={rest.alt ?? ""} />;
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("@/src/i18n/useLanguage", () => ({ useLanguage: () => ({ t: (text: string) => text }) }));
vi.mock("@/src/components/SessionProvider", () => ({ useAppSession: () => sessionState }));
vi.mock("@/src/services/Auth", () => ({ signInWithPassword: vi.fn() }));
vi.mock("@/src/utils/audit", () => ({ logActionImmediate: vi.fn() }));
vi.mock("@/src/utils/performanceLogger", () => ({ perfStart: vi.fn(), perfEnd: vi.fn(), perfMark: vi.fn() }));
vi.mock("@/src/services/passwordChangeNotice", () => ({
  hasPasswordChangeNotice: () => false,
  setPasswordChangeNotice: vi.fn(),
  subscribeToPasswordChangeNotice: () => () => {},
}));

import { signInWithPassword } from "@/src/services/Auth";
import LoginPage from "../page";

afterEach(() => {
  cleanup();
  replace.mockReset();
  sessionState = { session: null };
  window.history.replaceState({}, "", "/");
});

describe("LoginPage focus and share redirect", () => {
  it("preserves login input focus while editing credentials and redirects authenticated shared links", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<LoginPage />);

    const email = screen.getByLabelText("企业邮箱") as HTMLInputElement;
    await user.click(email);
    await user.type(email, "broker@colliers.com");
    expect(email).toHaveFocus();
    expect(email).toHaveValue("broker@colliers.com");

    const phone = screen.getByLabelText("手机号") as HTMLInputElement;
    await user.type(phone, "1380013800");
    expect(phone).toHaveFocus();
    phone.setSelectionRange(3, 3);
    await user.keyboard("9");
    expect(phone).toHaveFocus();
    expect(phone.selectionStart).toBe(4);
    expect(phone).toHaveValue("13890013800");

    const password = screen.getByLabelText("密码") as HTMLInputElement;
    await user.type(password, "Secret123");
    expect(password).toHaveFocus();

    const shareId = "11111111-1111-4111-8111-111111111111";
    window.history.replaceState({}, "", `/?pitchShare=${shareId}`);
    sessionState = { session: { user: { app_metadata: {} } } };
    rerender(<LoginPage />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith(`/intelligence/pitch/shared/${shareId}`));
  });
});

it('focuses the first invalid credential and keeps a valid share through forced password change', async () => {
  const user = userEvent.setup();
  const { rerender } = render(<LoginPage />);
  await user.click(screen.getByRole('button', { name: '登录' }));
  expect(screen.getByLabelText('企业邮箱')).toHaveFocus();
  await user.type(screen.getByLabelText('企业邮箱'), 'broker@example.org');
  await user.click(screen.getByRole('button', { name: '登录' }));
  expect(screen.getByLabelText('手机号')).toHaveFocus();
  expect(screen.getByLabelText('手机号')).toHaveAttribute('aria-invalid', 'true');
  const share = '11111111-1111-4111-8111-111111111111';
  window.history.replaceState({}, '', '/login?pitchShare=' + share);
  sessionState = { session: { user: { app_metadata: { must_change_password: true } } } };
  rerender(<LoginPage />);
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/settings?required=1&pitchShare=' + share));
});

it('submits an in-app admin password reset request with Vivi, Becky and Ron contact fallback', async () => {
  const user = userEvent.setup();
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
    ok: true,
    message: '重置申请已发送给系统管理员。管理员重置后会将临时密码发给你，使用临时密码登录后修改即可。',
  }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
  try {
    render(<LoginPage />);
    await user.click(screen.getByRole('button', { name: '忘记密码？' }));
    const dialog = screen.getByRole('dialog', { name: '申请重置密码' });
    expect(dialog).toHaveTextContent(/Vivi.*Becky.*Ron.*18801376617/);
    const emailFields = screen.getAllByLabelText('企业邮箱');
    const phoneFields = screen.getAllByLabelText('手机号');
    await user.type(emailFields[emailFields.length - 1], 'worker@colliers.com');
    await user.type(phoneFields[phoneFields.length - 1], '13800138000');
    await user.click(screen.getByRole('button', { name: '通知管理员重置密码' }));
    expect(await screen.findByText(/重置申请已发送给系统管理员/)).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/request-password-reset', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ email: 'worker@colliers.com', phone: '13800138000' }),
    }));
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([false, true])("quarterly recovery waits for fresh verification and respects password change %s", async required => {
  const user = userEvent.setup();
  window.history.replaceState({}, "", "/login?resume=quarterly");
  sessionState = { session: { sessionId: "old", user: {} } };
  const { rerender } = render(<LoginPage />);
  expect(replace).not.toHaveBeenCalled();
  vi.mocked(signInWithPassword, { partial: true }).mockResolvedValueOnce({ sessionId: "verified" });
  await user.type(screen.getByLabelText("企业邮箱"), "synthetic@example.invalid");
  await user.type(screen.getByLabelText("手机号"), "13800138000");
  await user.type(screen.getByLabelText("密码"), "synthetic");
  await user.click(screen.getByRole("button", { name: "登录" }));
  expect(signInWithPassword).toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
  sessionState = { session: { sessionId: "verified", user: { app_metadata: { must_change_password: required } } } };
  rerender(<LoginPage />);
  await waitFor(() => expect(replace).toHaveBeenCalledWith(required ? "/settings?required=1" : "/update"));
});
