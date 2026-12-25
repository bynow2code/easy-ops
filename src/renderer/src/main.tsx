import React from 'react'
import ReactDOM from 'react-dom/client'
import zhCN from 'antd/locale/zh_CN'
import enUS from 'antd/locale/en_US'
import { ConfigProvider } from 'antd'
import App from './App'
import { hydrateLocaleFromCache, useI18nStore } from './i18n'
import 'antd/dist/reset.css'
import './theme/theme.css'

// 首帧渲染前预填缓存语言,随后 App 内异步读取设置与系统 locale 校正
hydrateLocaleFromCache()

function Root(): JSX.Element {
  const locale = useI18nStore((s) => s.locale)
  return (
    <ConfigProvider locale={locale === 'zh' ? zhCN : enUS}>
      <App />
    </ConfigProvider>
  )
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
)
