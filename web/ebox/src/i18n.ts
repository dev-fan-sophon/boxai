import i18n from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { initReactI18next } from 'react-i18next'

import en from './i18n/locales/en.json'
import fr from './i18n/locales/fr.json'
import ja from './i18n/locales/ja.json'
import ru from './i18n/locales/ru.json'
import vi from './i18n/locales/vi.json'
import zh from './i18n/locales/zh.json'

// The page names its language, so screen readers, hyphenation and the glass date picker follow a switch.
i18n.on('languageChanged', (lang) => {
  document.documentElement.lang = lang
})

/** Same languages and detection key as the main site, so the agent follows its language choice. */
void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
      vi: { translation: vi },
      zh: { translation: zh },
      fr: { translation: fr },
      ru: { translation: ru },
      ja: { translation: ja },
    },
    fallbackLng: 'en',
    supportedLngs: ['en', 'vi', 'zh', 'fr', 'ru', 'ja'],
    nonExplicitSupportedLngs: true,
    keySeparator: false,
    nsSeparator: false,
    interpolation: { escapeValue: false },
    // The main site stores zhCN/zhTW; this app has one Chinese locale.
    detection: {
      order: ['localStorage', 'navigator'],
      caches: [],
      convertDetectedLanguage: (lng: string) => (lng.toLowerCase().startsWith('zh') ? 'zh' : lng),
    },
  })

export default i18n
