import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ImgHTMLAttributes } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const replace = vi.fn();
let sessionState: { session: { user: { app_metadata?: { must_change_password?: boolean } } } | null } = { session: null };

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

const resetPasswordForEmail = vi.hoisted(() => vi.fn());
vi.mock('@/src/services/supabaseClient', () => ({ supabase: { auth: { resetPasswordForEmail } } }));
it('opens company email recovery with an administrator fallback and sends the reset to settings', async () => {
  const user = userEvent.setup();
  resetPasswordForEmail.mockResolvedValue({ error: null });
  render(<LoginPage />);
  await user.click(screen.getByRole('button', { name: '忘记密码？' }));
  expect(screen.getByText(/团队管理员.*临时密码/)).toBeVisible();
  await user.type(screen.getByLabelText('公司邮箱'), 'worker@example.test');
  await user.click(screen.getByRole('button', { name: '发送重置邮件' }));
  expect(await screen.findByText(/查收重置邮件/)).toBeVisible();
  expect(resetPasswordForEmail).toHaveBeenCalledWith('worker@example.test', { redirectTo: window.location.origin + '/settings' });
});
