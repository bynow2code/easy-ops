import { createMacUpdater } from './mac'
import { createWinLinuxUpdater, type UpdateEvent } from './win-linux'
import type { ResolvedLocale } from '../../shared/locale'

export type { UpdateEvent }

export interface Updater {
  check: () => Promise<void>
  download: () => Promise<void>
  install: () => boolean | Promise<boolean>
}

export function createUpdater(
  emit: (event: UpdateEvent) => void,
  getLocale?: () => ResolvedLocale
): Updater {
  return process.platform === 'darwin' ? createMacUpdater(emit, getLocale) : createWinLinuxUpdater(emit, getLocale)
}
