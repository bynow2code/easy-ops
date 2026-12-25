import { beforeEach } from 'vitest'
import { useI18nStore } from '../../src/renderer/src/i18n'

/**
 * 产品默认语言是英文;而仓库既有大量组件测试按历史中文文案定位按钮/断言。
 * 这里在每个 jsdom 用例开始前把 store 预置为「显式中文 + 中文系统 locale」,
 * 使其不受产品默认值影响(若测试的 settings.get 桩没带 language 也维持 zh)。
 * 本钩子先于各测试文件自己的 beforeEach 执行 —— 测英文或语言切换的文件在自身 beforeEach 覆盖即可。
 */
if (typeof window !== 'undefined') {
  beforeEach(() => {
    useI18nStore.setState({ language: 'zh', systemLocale: 'zh-CN', locale: 'zh' })
  })
}
