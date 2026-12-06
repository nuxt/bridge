import { getCurrentInstance, reactive } from 'vue'
import type VueRouter from 'vue-router'
import type { Location, RawLocation, Route, NavigationFailure } from 'vue-router'
import { sanitizeStatusCode } from 'h3'
import { useRouter as useVueRouter, useRoute as useVueRoute } from 'vue-router/composables'
import { joinURL, withQuery } from 'ufo'
import { useNuxtApp, callWithNuxt, useRuntimeConfig } from '../nuxt'
import { getScriptProtocol, isAbsoluteHref } from '../utils/url'
import { createError, showError } from './error'
import type { NuxtError } from './error'

const URL_QUOTE_RE = /"/g

export function encodeURL (location: string, isExternalHost = false) {
  const url = new URL(location, 'http://localhost')
  if (!isExternalHost) {
    return url.pathname + url.search + url.hash
  }
  if (location.startsWith('//')) {
    return url.toString().replace(url.protocol, '')
  }
  return url.toString()
}

// Auto-import equivalents for `vue-router`
export const useRouter = () => {
  if (getCurrentInstance()) {
    return useVueRouter()
  }

  return useNuxtApp()?.nuxt2Context.app.router as VueRouter
}

// This provides an equivalent interface to `vue-router` (unlike legacy implementation)
export const useRoute = () => {
  if (getCurrentInstance()) {
    return useVueRoute()
  }

  const nuxtApp = useNuxtApp()

  if (!nuxtApp._route) {
    Object.defineProperty(nuxtApp, '__route', {
      get: () => nuxtApp.nuxt2Context.app.context.route
    })
    nuxtApp._route = reactive(nuxtApp.__route)
    const router = useRouter()
    router.afterEach(route => Object.assign(nuxtApp._route, route))
  }

  return nuxtApp._route as Route
}

export interface AddRouteMiddlewareOptions {
  global?: boolean
}

/** internal */
function convertToLegacyMiddleware (middleware: RouteMiddleware) {
  return async (ctx: any) => {
    // because the middleware is executed before the plugin
    ctx.$_nuxtApp._processingMiddleware = true
    const result = await callWithNuxt(ctx.$_nuxtApp, middleware, [ctx.route, ctx.from])
    delete ctx.$_nuxtApp._processingMiddleware
    if (result instanceof Error) {
      return ctx.error(result)
    }
    if (result === false) {
      // global middleware passes the result to `next` within `router.beforeEach`
      if (ctx._isGlobalMiddleware) {
        return result
      }
      // Nuxt 2 `middlewareSeries` stops calling the remaining middleware when `_redirected` is set
      ctx._redirected = true
      if (process.server && ctx.ssrContext['~renderResponse']) {
        ctx.ssrContext.redirected = true
        return
      }
      if (process.server || (!ctx.$_nuxtApp.payload.serverRendered && ctx.$_nuxtApp.isHydrating)) {
        return ctx.error(createError({ statusCode: 404, statusMessage: `Page Not Found: ${ctx.route.fullPath}` }))
      }
      ctx.next(false)
      ctx.$_nuxtApp.vue2App.$loading?.finish?.()
      return
    }
    if (result) {
      return ctx.redirect(result)
    }
    return result
  }
}

const isProcessingMiddleware = () => {
  try {
    if (useNuxtApp()._processingMiddleware) {
      return true
    }
  } catch {
    // Within an async middleware
    return true
  }
  return false
}

// Conditional types, either one or other
type Without<T, U> = { [P in Exclude<keyof T, keyof U>]?: never }
type XOR<T, U> = (T | U) extends Object ? (Without<T, U> & U) | (Without<U, T> & T) : T | U

export type OpenWindowFeatures = {
  popup?: boolean
  noopener?: boolean
  noreferrer?: boolean
} & XOR<{ width?: number }, { innerWidth?: number }>
  & XOR<{ height?: number }, { innerHeight?: number }>
  & XOR<{ left?: number }, { screenX?: number }>
  & XOR<{ top?: number }, { screenY?: number }>

export type OpenOptions = {
  target: '_blank' | '_parent' | '_self' | '_top' | (string & {})
  windowFeatures?: OpenWindowFeatures
}

export interface NavigateToOptions {
  replace?: boolean
  redirectCode?: number
  external?: boolean
  open?: OpenOptions
}

export const navigateTo = (to: RawLocation | undefined | null, options?: NavigateToOptions): Promise<void | Route | NavigationFailure | false> | false | void | RawLocation | Route => {
  if (!to) {
    to = '/'
  }
  const toPath = typeof to === 'string' ? to : 'path' in to ? resolveRouteObject(to) : useRouter().resolve(to).href

  // Early open handler
  if (process.client && options?.open) {
    const protocol = getScriptProtocol(toPath)
    if (protocol !== null) {
      throw new Error(`Cannot navigate to a URL with '${protocol}' protocol.`)
    }

    const { target = '_blank', windowFeatures = {} } = options.open

    const features = Object.entries(windowFeatures)
      .filter(([_, value]) => value !== undefined)
      .map(([feature, value]) => `${feature.toLowerCase()}=${value}`)
      .join(', ')

    open(toPath, target, features)
    return Promise.resolve()
  }

  const isExternalHost = isAbsoluteHref(toPath)
  const isExternal = options?.external || isExternalHost
  if (isExternal) {
    if (!options?.external) {
      throw new Error('Navigating to external URL is not allowed by default. Use `nagivateTo (url, { external: true })`.')
    }
    const protocol = getScriptProtocol(toPath)
    if (protocol !== null) {
      throw new Error(`Cannot navigate to a URL with '${protocol}' protocol.`)
    }
  }

  const inMiddleware = isProcessingMiddleware()

  // Early redirect on client-side
  if (process.client && !isExternal && inMiddleware) {
    return to
  }

  const router = useRouter()

  const nuxtApp = useNuxtApp()

  if (process.server) {
    if (nuxtApp.ssrContext) {
      const fullPath = typeof to === 'string' || isExternal ? toPath : router.resolve(to).resolved.fullPath || '/'
      const location = isExternal ? toPath : joinURL(useRuntimeConfig().app.baseURL, fullPath)

      const redirect = async function (response: any) {
        // @ts-expect-error
        await nuxtApp.callHook('app:redirected')

        const encodedLoc = location.replace(URL_QUOTE_RE, '%22')
        const encodedHeader = encodeURL(location, isExternalHost)

        nuxtApp.ssrContext!['~renderResponse'] = {
          statusCode: sanitizeStatusCode(options?.redirectCode || 302, 302),
          body: `<!DOCTYPE html><html><head><meta http-equiv="refresh" content="0; url=${encodedLoc}"></head></html>`,
          headers: { location: encodedHeader }
        }
        return response
      }

      // TODO: We wait to perform the redirect last in case any other middleware will intercept the redirect

      return redirect(!inMiddleware ? undefined : /* abort route navigation */ false)
    }
  }
  // Client-side redirection using vue-router
  if (isExternal) {
    if (options?.replace) {
      location.replace(toPath)
    } else {
      location.href = toPath
    }
    // Within in a Nuxt route middleware handler
    if (inMiddleware) {
      // Abort navigation when app is hydrated
      if (!nuxtApp.isHydrating) {
        return false
      }
      // When app is hydrating (i.e. on page load), we don't want to abort navigation as
      // it would lead to a 404 error / page that's blinking before location changes.
      return new Promise(() => {})
    }
    return Promise.resolve()
  }
  return options?.replace ? router.replace(to) : router.push(to)
}

/** This will abort navigation within a Nuxt route middleware handler. */
export const abortNavigation = (err?: string | Partial<NuxtError>) => {
  if (process.dev && !isProcessingMiddleware()) {
    throw new Error('abortNavigation() is only usable inside a route middleware handler.')
  }
  if (!err) { return false }

  err = createError(err)

  if (err.fatal) {
    const nuxtApp = useNuxtApp()
    callWithNuxt(nuxtApp, showError, [err as NuxtError])
  }

  throw err
}

type RouteMiddlewareReturn = void | Error | string | Location | boolean | Route

export interface RouteMiddleware {
  (to: Route, from: Route): RouteMiddlewareReturn | Promise<RouteMiddlewareReturn>
}

export const defineNuxtRouteMiddleware = (middleware: RouteMiddleware) => convertToLegacyMiddleware(middleware)

interface AddRouteMiddleware {
  (name: string, middleware: RouteMiddleware, options?: AddRouteMiddlewareOptions): void
  (middleware: RouteMiddleware): void
}

export const addRouteMiddleware: AddRouteMiddleware = (name: string | RouteMiddleware, middleware?: RouteMiddleware, options: AddRouteMiddlewareOptions = {}) => {
  const nuxtApp = useNuxtApp()
  if (options.global || typeof name === 'function') {
    nuxtApp._middleware.global.push(typeof name === 'function' ? name : middleware)
  } else {
    nuxtApp._middleware.named[name] = convertToLegacyMiddleware(middleware)
  }
}

/**
 * @internal
 */
export function resolveRouteObject (to: Exclude<RawLocation, string>) {
  return withQuery(to.path || '', to.query || {}) + (to.hash || '')
}
