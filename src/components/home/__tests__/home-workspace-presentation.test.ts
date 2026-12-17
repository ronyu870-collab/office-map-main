import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();

function read(path: string) {
  return readFileSync(resolve(root, path), 'utf8');
}

describe('Home workspace presentation contract', () => {
  it('keeps the Home product language Chinese and removes legacy marketing labels', () => {
    const home = read('src/components/home/HomeWorkspace.tsx');

    for (const label of [
      'MAP WORKBENCH',
      'QUARTERLY UPDATE',
      'LEASE SUBMISSION',
      'RESEARCH LIBRARY',
      'ADMIN CONSOLE',
      'Internal · Beijing',
      'Business workspaces',
      'Team activity',
      'System notice',
      '按业务进入',
      '辅助信息',
      '权限入口',
      '>工作台<',
      '>业务工作区<',
    ]) {
      expect(home).not.toContain(label);
    }

    expect(home).toContain("title: '北京办公楼市场地图'");
    expect(home).toContain("title: '季度数据填报'");
    expect(home).toContain("title: '租赁成交填报'");
    expect(home).toContain("title: '研究资料库'");
    expect(home).toContain("title: '系统管理'");
    expect(home).not.toContain('>常用工作<');
    expect(home).toContain('{t("团队动态")}');
    expect(home).toContain('aria-label={t("用户菜单")}');

    // Product names are sufficient navigation labels. Do not restore one-line
    // explanations that merely repeat what each workspace already says it is.
    expect(home).not.toContain('description: string');
    expect(home).not.toContain('MAP_WORKSPACE.description');
    expect(home).not.toContain('workspace.description');
  });

  it('keeps the established route, access, audit, and impersonation seams without dead launch flags', () => {
    const home = read('src/components/home/HomeWorkspace.tsx');

    for (const contract of [
      'useAppSession',
      'useImpersonation',
      'canAccessModule',
      'canAccessAdminConsole',
      'isModuleRestricted',
      'isDemoMode',
      "evaluatePermission(permissions, 'ai_chat')",
      "'ACCESS_DENIED'",
      "'LOGOUT'",
      "href: '/map'",
      "href: '/intelligence/pitch'",
      "href: '/update'",
      "href: '/lease-submission'",
      "href: '/oss'",
      "href: '/admin'",
      '当前账号无访问权限',
    ]) {
      expect(home).toContain(contract);
    }

    const activity = read('src/components/home/HomeTeamActivity.tsx');
    expect(activity).toContain('<CommunicationBoard');
    expect(activity).toContain('<NoticeBanner');

    expect(home).not.toContain("'ENTER_MODULE'");
    expect(home).not.toContain('UNDER_DEVELOPMENT_MODULES');
    expect(home).not.toContain('UnderDevelopmentModal');
    expect(home).not.toContain('judy.li@colliers.com');
    expect(home).not.toContain('isRestrictedAdmin');
    expect(home).toContain('LOCKED_SECOND_ROW_WORKSPACES');
    expect(home).toContain('SECONDARY_ROW_MAX_ITEMS = 4');

    const homeCss = read('src/components/home/HomeWorkspace.module.css');
    expect(homeCss).toContain('.primaryRow');
    expect(homeCss).toContain('.secondaryRow[data-columns="4"]');
  });

  it('keeps collaboration presentation secondary rather than chat-oriented', () => {
    const communication = read('src/components/CommunicationBoard.tsx');
    const notice = read('src/components/NoticeBanner.tsx');

    expect(communication).not.toContain('bg-[#003e7e]');
    expect(communication).not.toContain('animate-ping');
    expect(communication).not.toContain('实时更新');
    expect(communication).toContain('messages.slice(-4)');
    expect(communication).toContain('MAX_MESSAGES = 50');
    expect(communication).toContain("fullscreen ? '退出' : '查看交流'");

    expect(notice).not.toContain('animate-marquee');
    expect(notice).toContain('查看全部 ${notices.length} 条公告');
    expect(notice).toContain('visibleNotices = expanded ? notices : notices.slice(0, 3)');
    expect(notice).not.toContain('overflow-y-auto');
  });
});
