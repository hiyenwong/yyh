export function adminLabel(en: string, zh: string) {
  return { en, zh }
}

export function adminOption(value: string, en: string, zh: string) {
  return { value, label: adminLabel(en, zh) }
}

export function adminMessage(language: string, en: string, zh: string): string {
  return language === 'zh' ? zh : en
}
