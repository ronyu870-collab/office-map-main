export function cleanConversationTitle(value: string) {
  const title = value.trim().replace(/\s+/g, ' ');
  return title && Array.from(title).length <= 60 ? title : undefined;
}
