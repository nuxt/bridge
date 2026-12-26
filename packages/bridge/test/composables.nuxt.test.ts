// @vitest-environment happy-dom

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { navigateTo, useCookie } from '../src/runtime'

describe('useCookie', () => {
  beforeAll(() => {
    process.client = true
  })

  afterAll(() => {
    process.client = false
  })

  it('should set cookie value when called on client', () => {
    useCookie('cookie-watch-false', { default: () => 'foo', watch: false })
    expect(document.cookie).toContain('cookie-watch-false=foo')

    useCookie('cookie-watch-true', { default: () => 'foo', watch: true })
    expect(document.cookie).toContain('cookie-watch-true=foo')

    useCookie('cookie-readonly', { default: () => 'foo', readonly: true })
    expect(document.cookie).toContain('cookie-readonly=foo')
  })

  it('should keep number-like cookie values that cannot be safely parsed as strings', () => {
    const values = ['4e71375682906041', '9007199254740993', '12345678901234567890', '1.0', '-0', '1e3', 'Infinity']
    for (const [index, value] of values.entries()) {
      document.cookie = `cookie-unsafe-number-${index}=${value}`
      expect(useCookie(`cookie-unsafe-number-${index}`, { readonly: true }).value).toBe(value)
    }
  })

  it('should parse other cookie values as before', () => {
    const values: Array<[string, unknown]> = [
      ['42', 42],
      ['3.14', 3.14],
      ['true', true],
      [encodeURIComponent(JSON.stringify({ foo: 'bar' })), { foo: 'bar' }],
      ['hello', 'hello']
    ]
    for (const [index, [raw, expected]] of values.entries()) {
      document.cookie = `cookie-parsed-${index}=${raw}`
      expect(useCookie(`cookie-parsed-${index}`, { readonly: true }).value).toEqual(expected)
    }
  })
})

describe('navigateTo', () => {
  beforeAll(() => {
    process.client = true
  })

  afterAll(() => {
    process.client = false
  })

  it('should disallow navigation to external URLs by default', () => {
    expect(() => navigateTo('https://test.com')).toThrow('Navigating to external URL is not allowed by default.')
    expect(() => navigateTo('/\t/test.com')).toThrow('Navigating to external URL is not allowed by default.')
    expect(() => navigateTo('/\n\\test.com')).toThrow('Navigating to external URL is not allowed by default.')
  })

  it('should disallow navigation to data/script URLs', () => {
    const urls = [
      ['javascript:alert("hi")', 'javascript'],
      ['data:alert("hi")', 'data'],
      ['\0data:alert("hi")', 'data']
    ]
    for (const [url, protocol] of urls) {
      expect(() => navigateTo(url, { external: true })).toThrow(`Cannot navigate to a URL with '${protocol}:' protocol.`)
    }
  })

  it('should disallow opening data/script URLs via the `open` option', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    try {
      const urls = [
        ['javascript:alert("hi")', 'javascript'],
        ['data:alert("hi")', 'data'],
        ['vbscript:alert("hi")', 'vbscript'],
        ['\0javascript:alert("hi")', 'javascript']
      ]
      for (const [url, protocol] of urls) {
        expect(() => navigateTo(url, { open: { target: '_blank' } })).toThrow(`Cannot navigate to a URL with '${protocol}:' protocol.`)
      }
      expect(open).not.toHaveBeenCalled()
    } finally {
      open.mockRestore()
    }
  })

  it('should still allow opening safe URLs via the `open` option', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    try {
      expect(() => navigateTo('https://example.com', { open: { target: '_blank' } })).not.toThrow()
      expect(open).toHaveBeenCalledWith('https://example.com', '_blank', '')
    } finally {
      open.mockRestore()
    }
  })
})
