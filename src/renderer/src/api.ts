import type { Api, ApiMethod } from '../../main/ipc'

declare global {
  interface Window {
    junko: {
      invoke: (method: string, ...args: unknown[]) => Promise<unknown>
      on: (channel: string, cb: (payload: unknown) => void) => () => void
      pathForFile: (file: File) => string
    }
  }
}

type Ret<M extends ApiMethod> = Awaited<ReturnType<Api[M]>>

/** Typed call into the main process. Errors come back as rejected promises with the main-side message. */
export async function api<M extends ApiMethod>(method: M, ...args: Parameters<Api[M]>): Promise<Ret<M>> {
  try {
    return (await window.junko.invoke(method, ...args)) as Ret<M>
  } catch (e) {
    // Electron prefixes remote errors; keep only the human message.
    throw new Error(String((e as Error).message).replace(/^Error invoking remote method 'api': (Error: )?/, ''))
  }
}

export const on = <T,>(channel: string, cb: (payload: T) => void): (() => void) => window.junko.on(channel, cb as (p: unknown) => void)
export const pageUrl = (id: number): string => `junko://page/${id}`
export const thumbUrl = (id: number): string => `junko://thumb/${id}`
export const mediaUrl = (rel: string): string => `junko://media/${rel.split('/').map(encodeURIComponent).join('/')}`
