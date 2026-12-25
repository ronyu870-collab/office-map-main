export type SavedBuilding = {
  id: string;
  name?: string;
  former_names?: string[];
  renamed_from?: string | null;
  auto_added_former_name?: boolean;
};

export function cleanAliases(raw: string, name: string) {
  const seen = new Set([name.trim().toLowerCase()]);
  return raw
    .split(/[、，,；;\n]/)
    .map((value) => value.trim())
    .filter((value) => {
      const key = value.toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export function buildingReceipt(result?: SavedBuilding) {
  const old = result?.renamed_from;
  if (!old || !result.name || old === result.name) return '档案已保存';
  const headline = '楼宇已更名为「' + result.name + '」';
  if (!result.former_names?.some((name) => name.trim().toLowerCase() === old.trim().toLowerCase()))
    return headline + '。';
  return (
    headline +
    '，原名称「' +
    old +
    '」' +
    (result.auto_added_former_name ? '已自动保留为曾用名。' : '已在曾用名中。')
  );
}
